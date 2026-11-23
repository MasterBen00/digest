// D1 access: row types, mappers and the queries shared by the API, email and cron handlers.

import {
  DEFAULT_SETTINGS,
  type DigestContent,
  type Digest,
  type ForwardingNotice,
  type ItemSummary,
  type LinkRef,
  type NewsletterCard,
  type NewsletterDetail,
  type Settings,
  type SourceRow,
  type SourceStatus,
} from '../shared/types'
import { localDay } from '../shared/time'
import { plainText } from './lib/clean'
import { normaliseSettings } from './lib/settings'

export interface NewsletterRow {
  id: number
  message_id: string
  received_at: number
  sent_at: number | null
  source_id: number
  from_address: string
  newsletter: string
  list_id: string | null
  subject: string
  text: string
  links_json: string
  word_count: number
  forwarded: number
  forwarded_by: string | null
  unknown_sender: number
  status: 'pending' | 'summarised' | 'failed'
  attempts: number
  last_attempt_at: number | null
  error: string | null
  summary_json: string | null
  model: string | null
}

/** Columns for list views (everything except the full text). */
export const CARD_COLS =
  'id, received_at, subject, newsletter, from_address, forwarded, unknown_sender, status, word_count, summary_json, error'

const json = <T>(s: string | null | undefined, fallback: T): T => {
  if (!s) return fallback
  try {
    return JSON.parse(s) as T
  } catch {
    return fallback
  }
}

export function toCard(r: Pick<NewsletterRow, 'id' | 'received_at' | 'subject' | 'newsletter' | 'from_address' | 'forwarded' | 'unknown_sender' | 'status' | 'word_count' | 'summary_json' | 'error'>): NewsletterCard {
  return {
    id: r.id,
    receivedAt: r.received_at,
    subject: r.subject,
    newsletter: r.newsletter,
    fromAddress: r.from_address,
    forwarded: !!r.forwarded,
    unknownSender: !!r.unknown_sender,
    status: r.status,
    wordCount: r.word_count,
    summary: json<ItemSummary | null>(r.summary_json, null),
    error: r.error,
  }
}

export function toDetail(r: NewsletterRow, hasOriginalHtml: boolean): NewsletterDetail {
  return {
    ...toCard(r),
    text: r.text,
    hasOriginalHtml,
    forwardedBy: r.forwarded_by,
    listId: r.list_id,
    links: json<LinkRef[]>(r.links_json, []),
  }
}

// ---- Settings ---------------------------------------------------------------

export async function getSettings(db: D1Database): Promise<Settings> {
  const row = await db.prepare("SELECT value FROM settings WHERE key = 'settings'").first<{ value: string }>()
  return row ? normaliseSettings(json(row.value, {})) : { ...DEFAULT_SETTINGS }
}

export async function saveSettings(db: D1Database, s: Settings): Promise<void> {
  await db
    .prepare("INSERT INTO settings (key, value) VALUES ('settings', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
    .bind(JSON.stringify(s))
    .run()
}

export async function getMeta(db: D1Database, key: string): Promise<string | null> {
  return (await db.prepare('SELECT value FROM settings WHERE key = ?').bind(key).first<{ value: string }>())?.value ?? null
}

export async function setMeta(db: D1Database, key: string, value: string): Promise<void> {
  await db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').bind(key, value).run()
}

// ---- Sources ----------------------------------------------------------------

interface SourceDbRow {
  id: number
  address: string
  name: string
  list_id: string | null
  status: SourceStatus
  first_seen: number
  last_seen: number
  received_count: number
  dropped_count: number
}

export const toSource = (r: SourceDbRow): SourceRow => ({
  id: r.id,
  address: r.address,
  name: r.name,
  listId: r.list_id,
  status: r.status,
  firstSeen: r.first_seen,
  lastSeen: r.last_seen,
  receivedCount: r.received_count,
  droppedCount: r.dropped_count,
})

/** Creates or refreshes a source; returns it (with its current status). */
export async function touchSource(db: D1Database, s: { address: string; name: string; listId: string | null }, now: number): Promise<SourceDbRow> {
  const row = await db
    .prepare(
      `INSERT INTO sources (address, name, list_id, first_seen, last_seen) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(address) DO UPDATE SET last_seen = excluded.last_seen,
         name = CASE WHEN excluded.name <> '' THEN excluded.name ELSE sources.name END,
         list_id = COALESCE(excluded.list_id, sources.list_id)
       RETURNING *`,
    )
    .bind(s.address, s.name, s.listId, now, now)
    .first<SourceDbRow>()
  return row!
}

export async function listSources(db: D1Database): Promise<SourceRow[]> {
  const { results } = await db.prepare('SELECT * FROM sources ORDER BY last_seen DESC').all<SourceDbRow>()
  return results.map(toSource)
}

// ---- Search index -------------------------------------------------------------

export function indexNewsletterStmt(db: D1Database, r: { id: number; received_at: number; subject: string; newsletter: string; text: string; summary_json: string | null }, tz: string): D1PreparedStatement[] {
  const summary = json<ItemSummary | null>(r.summary_json, null)
  const body = [r.newsletter, summary ? `${summary.tldr}\n${summary.bullets.join('\n')}` : '', plainText(r.text)].filter(Boolean).join('\n\n')
  return [
    db.prepare("DELETE FROM search_fts WHERE kind = 'newsletter' AND ref_id = ?").bind(r.id),
    db.prepare("INSERT INTO search_fts (kind, ref_id, day, title, body) VALUES ('newsletter', ?, ?, ?, ?)").bind(r.id, localDay(r.received_at, tz), r.subject, body),
  ]
}

export function indexDigestStmt(db: D1Database, d: { id: number; day: string; content: DigestContent; items: NewsletterCard[] }): D1PreparedStatement[] {
  const body = [
    d.content.intro,
    ...d.content.topStories.map((s) => `${s.title}. ${s.summary}`),
    ...d.items.map((i) => `${i.newsletter}: ${i.subject}. ${i.summary?.tldr ?? ''}`),
  ].join('\n')
  return [
    db.prepare("DELETE FROM search_fts WHERE kind = 'digest' AND ref_id = ?").bind(d.id),
    db.prepare("INSERT INTO search_fts (kind, ref_id, day, title, body) VALUES ('digest', ?, ?, ?, ?)").bind(d.id, d.day, `Daily digest · ${d.day}`, body),
  ]
}

// ---- Digests ----------------------------------------------------------------

export interface DigestRow {
  id: number
  day: string
  created_at: number
  updated_at: number
  window_start: number
  window_end: number
  complete: number
  item_count: number
  intro: string
  content_json: string
  model: string
  error: string | null
}

export function toDigest(r: DigestRow): Digest {
  const stored = json<DigestContent & { items?: NewsletterCard[] }>(r.content_json, {
    intro: r.intro,
    topStories: [],
    topics: [],
    duplicates: [],
    windowStart: r.window_start,
    windowEnd: r.window_end,
  })
  const { items = [], ...content } = stored
  return {
    id: r.id,
    day: r.day,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    itemCount: r.item_count,
    model: r.model,
    error: r.error,
    content,
    items,
  }
}

export async function getDigest(db: D1Database, day: string): Promise<Digest | null> {
  const r = await db.prepare('SELECT * FROM digests WHERE day = ?').bind(day).first<DigestRow>()
  return r ? toDigest(r) : null
}

// ---- Notices ------------------------------------------------------------------

interface NoticeRow {
  id: number
  received_at: number
  subject: string
  code: string | null
  link: string | null
  requester: string | null
  verified: number
  dismissed: number
}

export async function listNotices(db: D1Database, includeDismissed = false): Promise<ForwardingNotice[]> {
  const { results } = await db
    .prepare(`SELECT * FROM notices ${includeDismissed ? '' : 'WHERE dismissed = 0'} ORDER BY received_at DESC LIMIT 20`)
    .all<NoticeRow>()
  return results.map((r) => ({
    id: r.id,
    receivedAt: r.received_at,
    subject: r.subject,
    code: r.code,
    link: r.link,
    requester: r.requester,
    verified: !!r.verified,
    dismissed: !!r.dismissed,
  }))
}

// ---- Login sessions (revocable; the cookie holds a signed session id) ----------

export async function createSessionRow(db: D1Database, id: string, passwordFp: string, now: number, ttlMs: number): Promise<void> {
  await db.prepare('INSERT INTO sessions (id, created_at, expires_at, password_fp) VALUES (?, ?, ?, ?)').bind(id, now, now + ttlMs, passwordFp).run()
}

/** Live = exists, not expired, and created under the current password. */
export async function sessionActive(db: D1Database, id: string, passwordFp: string, now: number): Promise<boolean> {
  return !!(await db.prepare('SELECT 1 AS ok FROM sessions WHERE id = ? AND expires_at > ? AND password_fp = ?').bind(id, now, passwordFp).first())
}

export async function deleteSession(db: D1Database, id: string): Promise<void> {
  await db.prepare('DELETE FROM sessions WHERE id = ?').bind(id).run()
}
