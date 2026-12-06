import { Hono, type Context } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import type { DigestListEntry, SearchHit, SourceStatus, TodayPayload } from '../shared/types'
import { currentEdition, isDay, localDay, nextDigestAt } from '../shared/time'
import {
  CARD_COLS,
  createSessionRow,
  deleteSession,
  getDigest,
  getSettings,
  listNotices,
  listSources,
  saveSettings,
  sessionActive,
  toCard,
  toDetail,
  type NewsletterRow,
} from './db'
import { checkPassword, newSessionId, passwordFingerprint, readSessionId, signSessionId } from './lib/session'
import { toFtsQuery, validateSettings } from './lib/settings'
import { ingestEmail, regenerateDigest, runCron, summariseNewsletter } from './pipeline'
import { channelsFromEnv, latestEmailDelivery } from './delivery'

type AppEnv = { Bindings: Env }
const app = new Hono<AppEnv>()

const SESSION_COOKIE = 'digest_session'
const SESSION_TTL_MS = 30 * 86_400_000

const authConfigured = (env: Env) => !!(env.APP_PASSWORD && env.SESSION_SECRET)
/** Session id from a validly signed cookie (the DB row still decides whether it's live). */
const cookieSessionId = (c: Context<AppEnv>) => readSessionId(getCookie(c, SESSION_COOKIE), c.env.SESSION_SECRET)
const currentPasswordFp = (env: Env) => passwordFingerprint(env.APP_PASSWORD, env.SESSION_SECRET)
const isAuthed = async (c: Context<AppEnv>) => {
  if (!authConfigured(c.env)) return false
  const id = await cookieSessionId(c)
  return !!id && (await sessionActive(c.env.DB, id, await currentPasswordFp(c.env), Date.now()))
}

app.onError((err, c) => {
  console.error(err)
  return c.json({ error: 'Internal error' }, 500)
})

// Private app: never cache API responses, never index anything.
app.use('/api/*', async (c, next) => {
  await next()
  c.header('cache-control', 'no-store')
  c.header('x-robots-tag', 'noindex, nofollow')
})

// ---- Auth (the only public endpoints) ----------------------------------------

app.get('/api/auth/session', async (c) => c.json({ configured: authConfigured(c.env), authenticated: await isAuthed(c) }))

app.post('/api/auth/login', async (c) => {
  if (!authConfigured(c.env)) return c.json({ error: 'Login is not configured: set APP_PASSWORD and SESSION_SECRET.' }, 503)
  const ip = c.req.header('cf-connecting-ip') ?? 'local'
  if (c.env.LOGIN_LIMITER) {
    const { success } = await c.env.LOGIN_LIMITER.limit({ key: ip })
    if (!success) return c.json({ error: 'Too many attempts. Try again in a minute.' }, 429)
  }
  const body = await c.req.json<{ password?: unknown }>().catch(() => ({}) as { password?: unknown })
  const password = typeof body.password === 'string' ? body.password : ''
  if (!(await checkPassword(password, c.env.APP_PASSWORD, c.env.SESSION_SECRET))) return c.json({ error: 'Wrong password' }, 401)
  const sessionId = newSessionId()
  await createSessionRow(c.env.DB, sessionId, await currentPasswordFp(c.env), Date.now(), SESSION_TTL_MS)
  setCookie(c, SESSION_COOKIE, await signSessionId(c.env.SESSION_SECRET, sessionId), {
    httpOnly: true,
    secure: new URL(c.req.url).protocol === 'https:',
    sameSite: 'Strict',
    path: '/',
    maxAge: SESSION_TTL_MS / 1000,
  })
  return c.json({ ok: true })
})

// Revokes the session server-side, so a copied cookie stops working too.
app.post('/api/auth/logout', async (c) => {
  const id = authConfigured(c.env) ? await cookieSessionId(c) : null
  if (id) await deleteSession(c.env.DB, id)
  deleteCookie(c, SESSION_COOKIE, { path: '/' })
  return c.json({ ok: true })
})

// Everything else needs a session. State-changing requests must be JSON, which (with the
// SameSite=Strict cookie) rules out cross-site form posts.
app.use('/api/*', async (c, next) => {
  if (!(await isAuthed(c))) return c.json({ error: 'Unauthorized' }, 401)
  if (c.req.method !== 'GET' && !c.req.header('content-type')?.includes('application/json')) {
    return c.json({ error: 'Expected application/json' }, 415)
  }
  await next()
})

const idParam = (c: Context<AppEnv>) => {
  const id = Number(c.req.param('id'))
  return Number.isInteger(id) && id > 0 ? id : null
}

// ---- Today / digests ----------------------------------------------------------

app.get('/api/today', async (c) => {
  const db = c.env.DB
  const settings = await getSettings(db)
  const now = Date.now()
  const cur = currentEdition(now, settings.digestTime, settings.timezone)
  const digest =
    (await getDigest(db, cur.day)) ??
    (await db.prepare('SELECT day FROM digests ORDER BY day DESC LIMIT 1').first<{ day: string }>().then((r) => (r ? getDigest(db, r.day) : null)))
  const since = digest ? digest.content.windowEnd : 0
  const [fresh, pending, notices] = await Promise.all([
    db.prepare(`SELECT ${CARD_COLS} FROM newsletters WHERE received_at >= ? ORDER BY received_at DESC LIMIT 50`).bind(since).all<NewsletterRow>(),
    db.prepare("SELECT COUNT(*) AS n FROM newsletters WHERE status = 'pending'").first<{ n: number }>(),
    listNotices(db),
  ])
  const payload: TodayPayload = {
    digest,
    fresh: fresh.results.map(toCard),
    pendingCount: pending?.n ?? 0,
    notices,
    nextDigestAt: nextDigestAt(now, settings.digestTime, settings.timezone),
    settings,
  }
  return c.json(payload)
})

app.get('/api/digests', async (c) => {
  const { results } = await c.env.DB.prepare('SELECT day, item_count, intro FROM digests ORDER BY day DESC LIMIT 400').all<{
    day: string
    item_count: number
    intro: string
  }>()
  const list: DigestListEntry[] = results.map((r) => ({ day: r.day, itemCount: r.item_count, intro: r.intro }))
  return c.json({ digests: list })
})

app.get('/api/digests/:day', async (c) => {
  const day = c.req.param('day')
  if (!isDay(day)) return c.json({ error: 'Not found' }, 404)
  const digest = await getDigest(c.env.DB, day)
  return digest ? c.json({ digest }) : c.json({ error: 'No digest for this day' }, 404)
})

app.post('/api/digests/regenerate', async (c) => {
  const body = await c.req.json<{ day?: unknown }>().catch(() => ({}) as { day?: unknown })
  const day = typeof body.day === 'string' && isDay(body.day) ? body.day : undefined
  const built = await regenerateDigest(c.env, day)
  return c.json({ day: built, digest: await getDigest(c.env.DB, built) })
})

// ---- Newsletters --------------------------------------------------------------

app.get('/api/newsletters', async (c) => {
  const db = c.env.DB
  const day = c.req.query('day')
  const source = Number(c.req.query('source'))
  const settings = await getSettings(db)
  let rows: NewsletterRow[]
  if (day && isDay(day)) {
    // local calendar day → a [start, end) range; widen by a day each side and filter in JS (tz-safe)
    const start = Date.parse(`${day}T00:00:00Z`) - 86_400_000
    const { results } = await db
      .prepare(`SELECT ${CARD_COLS} FROM newsletters WHERE received_at >= ? AND received_at < ? ORDER BY received_at DESC`)
      .bind(start, start + 3 * 86_400_000)
      .all<NewsletterRow>()
    rows = results.filter((r) => localDay(r.received_at, settings.timezone) === day)
  } else if (Number.isInteger(source) && source > 0) {
    rows = (await db.prepare(`SELECT ${CARD_COLS} FROM newsletters WHERE source_id = ? ORDER BY received_at DESC LIMIT 100`).bind(source).all<NewsletterRow>()).results
  } else {
    rows = (await db.prepare(`SELECT ${CARD_COLS} FROM newsletters ORDER BY received_at DESC LIMIT 100`).all<NewsletterRow>()).results
  }
  return c.json({ newsletters: rows.map(toCard) })
})

/** Days that have newsletters (for the archive), in the configured time zone. */
app.get('/api/archive', async (c) => {
  const db = c.env.DB
  const settings = await getSettings(db)
  const [{ results: rows }, { results: digests }] = await Promise.all([
    db.prepare('SELECT received_at FROM newsletters ORDER BY received_at DESC').all<{ received_at: number }>(),
    db.prepare('SELECT day, item_count, intro FROM digests ORDER BY day DESC LIMIT 400').all<{ day: string; item_count: number; intro: string }>(),
  ])
  const counts = new Map<string, number>()
  for (const r of rows) {
    const d = localDay(r.received_at, settings.timezone)
    counts.set(d, (counts.get(d) ?? 0) + 1)
  }
  const days = new Set([...counts.keys(), ...digests.map((d) => d.day)])
  const byDay = new Map(digests.map((d) => [d.day, d]))
  const list = [...days]
    .sort((a, b) => b.localeCompare(a))
    .map((day) => ({ day, received: counts.get(day) ?? 0, digest: byDay.has(day) ? { itemCount: byDay.get(day)!.item_count, intro: byDay.get(day)!.intro } : null }))
  return c.json({ days: list })
})

app.get('/api/newsletters/:id', async (c) => {
  const id = idParam(c)
  const row = id ? await c.env.DB.prepare('SELECT * FROM newsletters WHERE id = ?').bind(id).first<NewsletterRow>() : null
  if (!row) return c.json({ error: 'Not found' }, 404)
  const html = await c.env.DB.prepare('SELECT 1 AS x FROM newsletter_html WHERE newsletter_id = ?').bind(row.id).first()
  return c.json({ newsletter: toDetail(row, !!html) })
})

app.get('/api/newsletters/:id/original', async (c) => {
  const id = idParam(c)
  const row = id ? await c.env.DB.prepare('SELECT html FROM newsletter_html WHERE newsletter_id = ?').bind(id).first<{ html: string }>() : null
  if (!row) return c.json({ error: 'Original HTML not stored' }, 404)
  return c.json({ html: row.html })
})

app.post('/api/newsletters/:id/summarise', async (c) => {
  const id = idParam(c)
  if (!id) return c.json({ error: 'Not found' }, 404)
  await c.env.DB.prepare("UPDATE newsletters SET attempts = 0, status = 'pending' WHERE id = ?").bind(id).run()
  const ok = await summariseNewsletter(c.env, id)
  const row = await c.env.DB.prepare('SELECT * FROM newsletters WHERE id = ?').bind(id).first<NewsletterRow>()
  if (!row) return c.json({ error: 'Not found' }, 404)
  return c.json({ ok, newsletter: toDetail(row, false) }, ok ? 200 : 502)
})

app.delete('/api/newsletters/:id', async (c) => {
  const id = idParam(c)
  if (!id) return c.json({ error: 'Not found' }, 404)
  const db = c.env.DB
  await db.batch([
    db.prepare("DELETE FROM search_fts WHERE kind = 'newsletter' AND ref_id = ?").bind(id),
    db.prepare('DELETE FROM newsletter_html WHERE newsletter_id = ?').bind(id),
    db.prepare('DELETE FROM newsletters WHERE id = ?').bind(id),
  ])
  return c.json({ ok: true })
})

// ---- Search -------------------------------------------------------------------

app.get('/api/search', async (c) => {
  const q = toFtsQuery(c.req.query('q') ?? '')
  if (!q) return c.json({ hits: [] })
  const db = c.env.DB
  const { results } = await db
    .prepare(
      `SELECT kind, ref_id, day, title, snippet(search_fts, 4, char(2), char(3), '…', 18) AS snip
         FROM search_fts WHERE search_fts MATCH ? ORDER BY bm25(search_fts, 0, 0, 0, 4.0, 1.0) LIMIT 40`,
    )
    .bind(q)
    .all<{ kind: 'newsletter' | 'digest'; ref_id: number; day: string; title: string; snip: string }>()
  const ids = results.filter((r) => r.kind === 'newsletter').map((r) => r.ref_id)
  const meta = new Map<number, { newsletter: string; received_at: number }>()
  if (ids.length) {
    const { results: rows } = await db
      .prepare(`SELECT id, newsletter, received_at FROM newsletters WHERE id IN (${ids.map(() => '?').join(',')})`)
      .bind(...ids)
      .all<{ id: number; newsletter: string; received_at: number }>()
    for (const r of rows) meta.set(r.id, r)
  }
  const hits: SearchHit[] = results.map((r) => ({
    kind: r.kind,
    id: r.ref_id,
    day: r.day,
    title: r.title,
    subtitle: r.kind === 'digest' ? 'Daily digest' : (meta.get(r.ref_id)?.newsletter ?? ''),
    receivedAt: meta.get(r.ref_id)?.received_at ?? Date.parse(`${r.day}T00:00:00Z`),
    snippet: r.snip,
  }))
  return c.json({ hits })
})

// ---- Sources ------------------------------------------------------------------

app.get('/api/sources', async (c) => c.json({ sources: await listSources(c.env.DB) }))

app.put('/api/sources/:id', async (c) => {
  const id = idParam(c)
  const body = await c.req.json<{ status?: unknown }>().catch(() => ({}) as { status?: unknown })
  const status = body.status as SourceStatus
  if (!id || !['unknown', 'allowed', 'muted'].includes(status)) return c.json({ error: 'Bad request' }, 400)
  const db = c.env.DB
  await db.batch([
    db.prepare('UPDATE sources SET status = ? WHERE id = ?').bind(status, id),
    // once allowed, this sender's items stop showing the "unknown sender" flag
    db.prepare('UPDATE newsletters SET unknown_sender = ? WHERE source_id = ?').bind(status === 'unknown' ? 1 : 0, id),
  ])
  return c.json({ ok: true })
})

// ---- Settings & notices -------------------------------------------------------

app.get('/api/settings', async (c) => c.json({
  settings: await getSettings(c.env.DB),
  model: c.env.SUMMARISER === 'mock' ? 'mock' : c.env.AI_MODEL,
  raw: !!c.env.RAW,
  notificationsConfigured: channelsFromEnv(c.env).length > 0,
  latestEmailDelivery: await latestEmailDelivery(c.env),
}))

app.put('/api/settings', async (c) => {
  const parsed = validateSettings(await c.req.json().catch(() => null))
  if ('error' in parsed) return c.json({ error: parsed.error }, 400)
  await saveSettings(c.env.DB, parsed.value)
  return c.json({ settings: parsed.value })
})

app.get('/api/notices', async (c) => c.json({ notices: await listNotices(c.env.DB, c.req.query('all') === '1') }))

app.post('/api/notices/:id/dismiss', async (c) => {
  const id = idParam(c)
  if (!id) return c.json({ error: 'Not found' }, 404)
  await c.env.DB.prepare('UPDATE notices SET dismissed = 1 WHERE id = ?').bind(id).run()
  return c.json({ ok: true })
})

app.all('/api/*', (c) => c.json({ error: 'Not found' }, 404))

export default {
  fetch: app.fetch,

  /** Cloudflare Email Routing → this Worker (route digest@… to it). */
  async email(message, env, ctx) {
    const raw = new Uint8Array(await new Response(message.raw).arrayBuffer())
    const result = await ingestEmail(env, raw)
    console.log(`[email] from ${message.from}: ${result.kind}${'reason' in result ? ` (${result.reason})` : ''}`)
    // Summarise right away; the cron retries anything that fails.
    if (result.kind === 'stored') ctx.waitUntil(summariseNewsletter(env, result.id))
  },

  async scheduled(controller, env, ctx) {
    ctx.waitUntil(
      runCron(env, controller.scheduledTime || Date.now()).then((log) => {
        if (log.length) console.log(`[cron] ${log.join('; ')}`)
      }),
    )
  },
} satisfies ExportedHandler<Env>
