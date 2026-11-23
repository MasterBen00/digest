import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS } from '../shared/types'
import worker from '../worker/index'
import { checkPassword, passwordFingerprint, readSessionId, signSessionId } from '../worker/lib/session'
import { cleanup } from '../worker/pipeline'
import { fakeD1 } from './helpers/fake-d1'

const SECRET = 'test-secret'

describe('sessions', () => {
  it('signs session ids and rejects tampering', async () => {
    const id = 'abcdefghijklmnopqrstuvwx'
    const cookie = await signSessionId(SECRET, id)
    expect(await readSessionId(cookie, SECRET)).toBe(id)
    expect(await readSessionId(cookie, 'other-secret')).toBeNull()
    const [, sig] = cookie.split('.')
    expect(await readSessionId(`abcdefghijklmnopqrstuvwy.${sig}`, SECRET)).toBeNull()
    expect(await readSessionId(undefined, SECRET)).toBeNull()
    expect(await readSessionId('garbage', SECRET)).toBeNull()
  })

  it('fingerprints the password without revealing it', async () => {
    const fp = await passwordFingerprint('hunter2', SECRET)
    expect(fp).not.toContain('hunter2')
    expect(fp).toBe(await passwordFingerprint('hunter2', SECRET))
    expect(fp).not.toBe(await passwordFingerprint('hunter3', SECRET))
    expect(fp).not.toBe(await passwordFingerprint('hunter2', 'other-secret'))
  })

  it('compares passwords', async () => {
    expect(await checkPassword('hunter2', 'hunter2', SECRET)).toBe(true)
    expect(await checkPassword('hunter', 'hunter2', SECRET)).toBe(false)
  })
})

describe('API protection', () => {
  let attempts = 0
  const env = {
    APP_PASSWORD: 'correct horse',
    SESSION_SECRET: SECRET,
    LOGIN_LIMITER: { limit: async () => ({ success: ++attempts <= 3 }) },
    DB: fakeD1() as unknown as D1Database,
  } as unknown as Env
  const ctx = { waitUntil() {}, passThroughOnException() {}, props: {} } as unknown as ExecutionContext
  const call = (path: string, init: RequestInit = {}) => worker.fetch!(new Request(`https://digest.test${path}`, init) as never, env, ctx) as Promise<Response>
  const login = (password: string) => call('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password }) })

  it('rejects every data endpoint without a session', async () => {
    for (const [method, path] of [
      ['GET', '/api/today'],
      ['GET', '/api/digests'],
      ['GET', '/api/newsletters/1'],
      ['GET', '/api/newsletters/1/original'],
      ['GET', '/api/search?q=x'],
      ['GET', '/api/sources'],
      ['GET', '/api/settings'],
      ['PUT', '/api/settings'],
      ['POST', '/api/digests/regenerate'],
      ['GET', '/api/nope'],
    ] as const) {
      const res = await call(path, { method, headers: { 'content-type': 'application/json' }, body: method === 'GET' ? undefined : '{}' })
      expect(res.status, `${method} ${path}`).toBe(401)
      expect(res.headers.get('cache-control')).toBe('no-store')
    }
  })

  it('logs in with the right password only, sets a strict httpOnly cookie, and rate-limits', async () => {
    attempts = 0
    expect((await login('wrong')).status).toBe(401)
    const ok = await login('correct horse')
    expect(ok.status).toBe(200)
    const cookie = ok.headers.get('set-cookie') ?? ''
    expect(cookie).toMatch(/^digest_session=[\w-]{24}\.[\w-]+;/)
    expect(cookie).toMatch(/HttpOnly/i)
    expect(cookie).toMatch(/SameSite=Strict/i)
    expect(cookie).toMatch(/Secure/i)

    const session = await call('/api/auth/session', { headers: { cookie: cookie.split(';')[0]! } })
    expect(await session.json()).toEqual({ configured: true, authenticated: true })

    // non-JSON writes are refused even with a session (CSRF guard)
    const form = await call('/api/settings', { method: 'PUT', headers: { cookie: cookie.split(';')[0]!, 'content-type': 'application/x-www-form-urlencoded' }, body: 'a=b' })
    expect(form.status).toBe(415)

    expect((await login('correct horse')).status).toBe(200) // 3rd attempt
    expect((await login('correct horse')).status).toBe(429) // 4th: limited
  })

  it('refuses to log anyone in when secrets are missing', async () => {
    const res = await worker.fetch!(
      new Request('https://digest.test/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"password":""}' }) as never,
      { ...env, APP_PASSWORD: '' } as Env,
      ctx,
    )
    expect(res.status).toBe(503)
  })
})

describe('revocable sessions', () => {
  const ctx = { waitUntil() {}, passThroughOnException() {}, props: {} } as unknown as ExecutionContext
  function harness() {
    const db = fakeD1()
    const env = { APP_PASSWORD: 'correct horse', SESSION_SECRET: SECRET, DB: db } as unknown as Env
    const call = (path: string, init: RequestInit = {}, e: Env = env) =>
      worker.fetch!(new Request(`https://digest.test${path}`, init) as never, e, ctx) as Promise<Response>
    const login = async () => {
      const res = await call('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: 'correct horse' }) })
      expect(res.status).toBe(200)
      return (res.headers.get('set-cookie') ?? '').split(';')[0]!
    }
    const authed = async (cookie: string, e: Env = env) =>
      ((await (await call('/api/auth/session', { headers: { cookie } }, e)).json()) as { authenticated: boolean }).authenticated
    const count = () => (db.raw.prepare('SELECT COUNT(*) AS n FROM sessions').get() as { n: number }).n
    return { db, env, call, login, authed, count }
  }

  it('stores a password fingerprint, never the password', async () => {
    const h = harness()
    await h.login()
    const row = h.db.raw.prepare('SELECT * FROM sessions').get() as Record<string, unknown>
    expect(row.password_fp).toBe(await passwordFingerprint('correct horse', SECRET))
    expect(JSON.stringify(row)).not.toContain('correct horse')
  })

  it('logout revokes the session server-side, so a copied cookie stops working', async () => {
    const h = harness()
    const cookie = await h.login()
    const other = await h.login()
    expect(await h.authed(cookie)).toBe(true)
    const out = await h.call('/api/auth/logout', { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: '{}' })
    expect(out.status).toBe(200)
    expect(await h.authed(cookie)).toBe(false)
    expect((await h.call('/api/today', { headers: { cookie } })).status).toBe(401)
    expect(await h.authed(other)).toBe(true) // only that session
  })

  it('changing APP_PASSWORD signs every session out', async () => {
    const h = harness()
    const cookie = await h.login()
    const changed = { ...h.env, APP_PASSWORD: 'new password' } as Env
    expect(await h.authed(cookie, changed)).toBe(false)
    expect((await h.call('/api/settings', { headers: { cookie } }, changed)).status).toBe(401)
  })

  it('rejects an expired session row, and the daily cleanup prunes it', async () => {
    const h = harness()
    const cookie = await h.login()
    await h.login()
    h.db.raw.prepare('UPDATE sessions SET expires_at = ? WHERE rowid = 1').run(Date.now() - 1)
    expect(await h.authed(cookie)).toBe(false)
    await cleanup(h.env, DEFAULT_SETTINGS, Date.now())
    expect(h.count()).toBe(1)
  })
})
