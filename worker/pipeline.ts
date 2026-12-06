// The pipeline: ingest an email → summarise items → build the daily digest → clean up.

import type { DigestContent, NewsletterCard, Settings } from '../shared/types'
import { addDays, currentEdition, editionFor, localDay, type Edition } from '../shared/time'
import { getSummariser } from './ai/summariser'
import {
  CARD_COLS,
  getMeta,
  getSettings,
  indexDigestStmt,
  indexNewsletterStmt,
  setMeta,
  toCard,
  touchSource,
  type NewsletterRow,
} from './db'
import { deliverDigest, retryDigestNotifications } from './delivery'
import { textForModel } from './lib/clean'
import { fallbackTopStories, findDuplicates, groupByTopic, orderedItems, verifyStoryItems, type DigestItem } from './lib/digest'
import { processEmail } from './lib/message'

export const MAX_ATTEMPTS = 3
/** Wait this long before retrying a failed summary from the cron. */
const RETRY_AFTER_MS = 10 * 60_000

export type IngestResult =
  | { kind: 'stored'; id: number; unknownSender: boolean }
  | { kind: 'duplicate' }
  | { kind: 'dropped'; reason: 'muted' | 'not-allowed' }
  | { kind: 'notice'; id: number }

// ---------------------------------------------------------------------------
// Ingest

export async function ingestEmail(env: Env, raw: ArrayBuffer | Uint8Array | string, now = Date.now()): Promise<IngestResult> {
  const p = await processEmail(raw)
  const db = env.DB

  if (p.kind === 'forwarding-confirmation') {
    const c = p.confirmation!
    const row = await db
      .prepare('INSERT INTO notices (kind, received_at, subject, code, link, requester, verified) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id')
      .bind('gmail-forwarding', now, p.subject.slice(0, 300), c.code, c.link, c.requester, c.verified ? 1 : 0)
      .first<{ id: number }>()
    return { kind: 'notice', id: row!.id }
  }

  const settings = await getSettings(db)
  const source = await touchSource(db, p.sender, now)
  if (source.status === 'muted' || (settings.allowlistMode === 'strict' && source.status !== 'allowed')) {
    await db.prepare('UPDATE sources SET dropped_count = dropped_count + 1 WHERE id = ?').bind(source.id).run()
    return { kind: 'dropped', reason: source.status === 'muted' ? 'muted' : 'not-allowed' }
  }

  const unknownSender = source.status === 'unknown'
  const inserted = await db
    .prepare(
      `INSERT INTO newsletters (message_id, received_at, sent_at, source_id, from_address, newsletter, list_id, subject, text,
         links_json, word_count, forwarded, forwarded_by, unknown_sender)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(message_id) DO NOTHING RETURNING id`,
    )
    .bind(
      p.messageId,
      now,
      p.sentAt,
      source.id,
      p.sender.address,
      p.sender.name,
      p.sender.listId,
      p.subject.slice(0, 500),
      p.text,
      JSON.stringify(p.links),
      p.wordCount,
      p.forwarded ? 1 : 0,
      p.forwardedBy,
      unknownSender ? 1 : 0,
    )
    .first<{ id: number }>()
  if (!inserted) return { kind: 'duplicate' }

  const id = inserted.id
  const stmts: D1PreparedStatement[] = [
    db.prepare('UPDATE sources SET received_count = received_count + 1 WHERE id = ?').bind(source.id),
    ...indexNewsletterStmt(db, { id, received_at: now, subject: p.subject, newsletter: p.sender.name, text: p.text, summary_json: null }, settings.timezone),
  ]
  if (p.html) stmts.push(db.prepare('INSERT INTO newsletter_html (newsletter_id, html) VALUES (?, ?)').bind(id, p.html))
  await db.batch(stmts)

  if (env.RAW) {
    // Optional raw archive (R2). Failure here must not lose the newsletter.
    try {
      await env.RAW.put(`${localDay(now, settings.timezone)}/${id}.eml`, raw, { httpMetadata: { contentType: 'message/rfc822' } })
    } catch (e) {
      console.warn('[ingest] R2 put failed', e)
    }
  }
  return { kind: 'stored', id, unknownSender }
}

// ---------------------------------------------------------------------------
// Summaries

export async function summariseNewsletter(env: Env, id: number, settings?: Settings): Promise<boolean> {
  const db = env.DB
  const s = settings ?? (await getSettings(db))
  const row = await db.prepare('SELECT * FROM newsletters WHERE id = ?').bind(id).first<NewsletterRow>()
  if (!row) return false
  const summariser = getSummariser(env)
  const links = JSON.parse(row.links_json || '[]')
  const now = Date.now()
  try {
    const summary = await summariser.summariseItem(
      { newsletter: row.newsletter, subject: row.subject, text: textForModel(row.text, links), links },
      { length: s.summaryLength, language: s.language, priorityTopics: s.priorityTopics },
    )
    const summaryJson = JSON.stringify(summary)
    await db.batch([
      db
        .prepare("UPDATE newsletters SET status = 'summarised', summary_json = ?, model = ?, error = NULL, attempts = attempts + 1, last_attempt_at = ? WHERE id = ?")
        .bind(summaryJson, summariser.model, now, id),
      ...indexNewsletterStmt(db, { ...row, summary_json: summaryJson }, s.timezone),
    ])
    return true
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    console.error(`[summarise] #${id} failed:`, msg)
    await db
      .prepare(
        `UPDATE newsletters SET attempts = attempts + 1, last_attempt_at = ?, error = ?,
           status = CASE WHEN attempts + 1 >= ? THEN 'failed' ELSE 'pending' END WHERE id = ?`,
      )
      .bind(now, msg.slice(0, 500), MAX_ATTEMPTS, id)
      .run()
    return false
  }
}

/** Summarises items that are still pending (new, or failed and due for a retry). */
export async function summarisePending(env: Env, opts: { limit?: number; windowStart?: number; windowEnd?: number } = {}): Promise<number> {
  const now = Date.now()
  const { results } = await env.DB.prepare(
    `SELECT id FROM newsletters
      WHERE status = 'pending' AND attempts < ? AND (last_attempt_at IS NULL OR last_attempt_at < ?)
        AND received_at >= ? AND received_at < ?
      ORDER BY received_at LIMIT ?`,
  )
    .bind(MAX_ATTEMPTS, now - RETRY_AFTER_MS, opts.windowStart ?? 0, opts.windowEnd ?? Number.MAX_SAFE_INTEGER, opts.limit ?? 5)
    .all<{ id: number }>()
  const settings = await getSettings(env.DB)
  let ok = 0
  for (const { id } of results) if (await summariseNewsletter(env, id, settings)) ok++
  return ok
}

// ---------------------------------------------------------------------------
// Digest

export async function buildDigest(env: Env, edition: Edition, opts: { complete: boolean }): Promise<number> {
  const db = env.DB
  const settings = await getSettings(db)
  const now = Date.now()

  // Give pending items in the window one more chance first (bounded, so the digest isn't held up).
  await summarisePending(env, { windowStart: edition.windowStart, windowEnd: edition.windowEnd, limit: 8 })

  const { results } = await db
    .prepare(`SELECT ${CARD_COLS} FROM newsletters WHERE received_at >= ? AND received_at < ? ORDER BY received_at`)
    .bind(edition.windowStart, edition.windowEnd)
    .all<NewsletterRow>()
  const cards: NewsletterCard[] = results.map(toCard)
  const items: DigestItem[] = cards.map((c) => ({ id: c.id, newsletter: c.newsletter, receivedAt: c.receivedAt, summary: c.summary }))

  const topics = groupByTopic(items, settings.priorityTopics)
  const ordered = orderedItems(items, topics)
  const { duplicates, clusters } = findDuplicates(ordered)

  let intro = ''
  let topStories = fallbackTopStories(ordered, clusters, topics)
  let error: string | null = null
  const summariser = getSummariser(env)
  const summarised = cards.filter((c) => c.summary)
  if (summarised.length) {
    try {
      const r = await summariser.writeIntro(
        {
          day: edition.day,
          items: summarised.map((c) => ({ id: c.id, newsletter: c.newsletter, subject: c.subject, tldr: c.summary!.tldr, bullets: c.summary!.bullets })),
          overlaps: clusters.slice(0, 8),
        },
        { length: settings.summaryLength, language: settings.language, priorityTopics: settings.priorityTopics },
      )
      intro = r.intro
      const verified = verifyStoryItems(r.topStories, items)
      if (verified.length) topStories = verified
    } catch (e) {
      error = `Intro unavailable: ${e instanceof Error ? e.message : String(e)}`.slice(0, 300)
      console.error('[digest]', error)
    }
  }
  if (!intro) {
    intro = cards.length
      ? `${cards.length} newsletter${cards.length === 1 ? '' : 's'} arrived for this edition.`
      : 'No newsletters arrived for this edition.'
  }
  const failed = cards.length - summarised.length
  if (failed && !error) error = `${failed} newsletter${failed === 1 ? '' : 's'} could not be summarised yet.`

  const content: DigestContent = { intro, topStories, topics, duplicates, windowStart: edition.windowStart, windowEnd: edition.windowEnd }
  const row = await db
    .prepare(
      `INSERT INTO digests (day, created_at, updated_at, window_start, window_end, complete, item_count, intro, content_json, model, error)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(day) DO UPDATE SET updated_at = excluded.updated_at, window_start = excluded.window_start,
         window_end = excluded.window_end, complete = MAX(digests.complete, excluded.complete), item_count = excluded.item_count,
         intro = excluded.intro, content_json = excluded.content_json, model = excluded.model, error = excluded.error
       RETURNING id`,
    )
    .bind(edition.day, now, now, edition.windowStart, edition.windowEnd, opts.complete ? 1 : 0, cards.length, intro, JSON.stringify({ ...content, items: cards }), summariser.model, error)
    .first<{ id: number }>()
  const id = row!.id
  await db.batch(indexDigestStmt(db, { id, day: edition.day, content, items: cards }))
  return id
}

/** "Regenerate": rebuild the given day, or today's edition (cut at `now` before its scheduled time). */
export async function regenerateDigest(env: Env, day?: string): Promise<string> {
  const s = await getSettings(env.DB)
  const now = Date.now()
  const cur = currentEdition(now, s.digestTime, s.timezone)
  const edition = !day || day === cur.day ? cur : editionFor(day, s.digestTime, s.timezone)
  await buildDigest(env, edition, { complete: edition === cur ? cur.due : edition.windowEnd <= now })
  if (edition === cur && cur.due) await deliverDigest(env, cur, s, now)
  return edition.day
}

// ---------------------------------------------------------------------------
// Cron

export async function runCron(env: Env, now = Date.now()): Promise<string[]> {
  const log: string[] = []
  const s = await getSettings(env.DB)

  const summarised = await summarisePending(env, { limit: 5 })
  if (summarised) log.push(`summarised ${summarised}`)

  const cur = currentEdition(now, s.digestTime, s.timezone)
  if (cur.due) {
    // Build once per day; rebuild if an earlier build stopped short of the window (a manual
    // regenerate before the digest time, or the digest time was moved later).
    const existing = await env.DB.prepare('SELECT window_end, complete FROM digests WHERE day = ?').bind(cur.day).first<{ window_end: number; complete: number }>()
    if (!existing?.complete || existing.window_end < cur.windowEnd) {
      await buildDigest(env, cur, { complete: true })
      log.push(`built digest ${cur.day}`)
    }
    await deliverDigest(env, cur, s, now)
  }
  await retryDigestNotifications(env, s, now)

  // Retention, once per local day.
  const today = localDay(now, s.timezone)
  if ((await getMeta(env.DB, 'last_cleanup_day')) !== today) {
    const r = await cleanup(env, s, now)
    await setMeta(env.DB, 'last_cleanup_day', today)
    log.push(`cleanup: ${r.newsletters} newsletters, ${r.digests} digests`)
  }
  return log
}

export async function cleanup(env: Env, s: Settings, now = Date.now()): Promise<{ newsletters: number; digests: number }> {
  const db = env.DB
  const nlCutoff = now - s.retentionNewsletterDays * 86_400_000
  const dgCutoffDay = addDays(localDay(now, s.timezone), -s.retentionDigestDays)
  const [, , nl, , dg, ,] = await db.batch([
    db.prepare("DELETE FROM search_fts WHERE kind = 'newsletter' AND ref_id IN (SELECT id FROM newsletters WHERE received_at < ?)").bind(nlCutoff),
    db.prepare('DELETE FROM newsletter_html WHERE newsletter_id IN (SELECT id FROM newsletters WHERE received_at < ?)').bind(nlCutoff),
    db.prepare('DELETE FROM newsletters WHERE received_at < ?').bind(nlCutoff),
    db.prepare("DELETE FROM search_fts WHERE kind = 'digest' AND ref_id IN (SELECT id FROM digests WHERE day < ?)").bind(dgCutoffDay),
    db.prepare('DELETE FROM digests WHERE day < ?').bind(dgCutoffDay),
    db.prepare('DELETE FROM notices WHERE received_at < ?').bind(now - 30 * 86_400_000),
    db.prepare('DELETE FROM sessions WHERE expires_at <= ?').bind(now),
  ])
  if (env.RAW) {
    // R2 raw emails follow the newsletter retention (one prefix per local day).
    const cutoffDay = localDay(nlCutoff, s.timezone)
    const listed = await env.RAW.list({ limit: 500 })
    const old = listed.objects.filter((o) => o.key.slice(0, 10) < cutoffDay).map((o) => o.key)
    if (old.length) await env.RAW.delete(old)
  }
  return { newsletters: nl?.meta.changes ?? 0, digests: dg?.meta.changes ?? 0 }
}
