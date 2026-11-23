import { describe, expect, it } from 'vitest'
import worker from '../worker/index'
import { checkPassword, createSession, verifySession } from '../worker/lib/session'

const SECRET = 'test-secret'

describe('sessions', () => {
  it('signs and verifies, rejects tampering and expiry', async () => {
    const now = 1_000_000
    const token = await createSession(SECRET, now, 60_000)
    expect(await verifySession(token, SECRET, now + 1)).toBe(true)
    expect(await verifySession(token, 'other-secret', now + 1)).toBe(false)
    expect(await verifySession(token, SECRET, now + 60_001)).toBe(false)
    const [exp, sig] = token.split('.')
    expect(await verifySession(`${Number(exp) + 999999}.${sig}`, SECRET, now)).toBe(false)
    expect(await verifySession(undefined, SECRET, now)).toBe(false)
    expect(await verifySession('garbage', SECRET, now)).toBe(false)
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
    DB: {} as D1Database, // never reached without a session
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
    expect(cookie).toMatch(/^digest_session=\d+\.[\w-]+;/)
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
