// Single-user sessions: cookie value = "<sessionId>.<base64url HMAC-SHA256(sessionId)>". The id names a row
// in the `sessions` table (worker/db.ts), so logout can revoke it, and the row records a fingerprint of
// APP_PASSWORD, so changing the password signs every session out.

const enc = new TextEncoder()

function b64url(buf: ArrayBuffer): string {
  let s = ''
  for (const b of new Uint8Array(buf)) s += String.fromCharCode(b)
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

async function hmac(secret: string, data: string): Promise<ArrayBuffer> {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return crypto.subtle.sign('HMAC', key, enc.encode(data))
}

/** Constant-time string comparison. */
export function safeEqual(a: string, b: string): boolean {
  const x = enc.encode(a)
  const y = enc.encode(b)
  let diff = x.length ^ y.length
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0)
  return diff === 0
}

/** Compares a password without leaking length or content through timing (both sides hashed first). */
export async function checkPassword(given: string, expected: string, secret: string): Promise<boolean> {
  const [a, b] = await Promise.all([hmac(secret, given), hmac(secret, expected)])
  return safeEqual(b64url(a), b64url(b))
}

/** Cookie value for a session id. */
export async function signSessionId(secret: string, id: string): Promise<string> {
  return `${id}.${b64url(await hmac(secret, `session:${id}`))}`
}

/** The session id from a cookie value if its signature is valid, else null. The DB row still decides. */
export async function readSessionId(cookie: string | undefined, secret: string): Promise<string | null> {
  if (!cookie) return null
  const [id, sig, extra] = cookie.split('.')
  if (!id || !sig || extra !== undefined || !/^[A-Za-z0-9_-]{16,64}$/.test(id)) return null
  return safeEqual(sig, b64url(await hmac(secret, `session:${id}`))) ? id : null
}

/** Short fingerprint of the password (HMAC under the session secret; the password itself is never stored). */
export async function passwordFingerprint(password: string, secret: string): Promise<string> {
  return b64url(await hmac(secret, `password-fingerprint:${password}`)).slice(0, 22)
}

/** Random URL-safe session id, 144 bits. */
export function newSessionId(): string {
  return b64url(crypto.getRandomValues(new Uint8Array(18)).buffer)
}
