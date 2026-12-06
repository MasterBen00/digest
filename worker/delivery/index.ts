import type { EmailDeliveryStatus, Settings } from '../../shared/types'

interface DeliveryChannel {
  name: string
  destination: string
  message(day: string): string
  deliver(body: string, key: string): Promise<void>
}

interface DeliveryAttempt {
  digest_id: number
  request_body: string
  provider_key: string
  attempts: number
}

const RETRY_INTERVAL = 15 * 60_000
// Stay within the provider's 24-hour idempotency window.
const RETRY_WINDOW = 23 * 60 * 60_000

export async function latestEmailDelivery(env: Env, now = Date.now()): Promise<EmailDeliveryStatus | null> {
  const email = channelsFromEnv(env).find(({ name }) => name === 'email')
  if (!email) return null

  const row = await env.DB.prepare(
    `SELECT d.day, l.attempts, l.delivered_at, l.first_attempt_at, l.next_attempt_at
     FROM digest_deliveries l JOIN digests d ON d.id = l.digest_id
     WHERE l.channel = ? AND l.destination = ? ORDER BY d.day DESC LIMIT 1`,
  ).bind(email.name, email.destination).first<{
    day: string; attempts: number; delivered_at: number | null; first_attempt_at: number; next_attempt_at: number
  }>()
  if (!row) return null
  const state = row.delivered_at !== null ? 'accepted' : now - row.first_attempt_at >= RETRY_WINDOW ? 'expired' : 'pending'
  return {
    day: row.day,
    state,
    attempts: row.attempts,
    acceptedAt: row.delivered_at,
    retryAt: state === 'pending' && row.next_attempt_at < row.first_attempt_at + RETRY_WINDOW ? row.next_attempt_at : null,
  }
}

export function channelsFromEnv(env: Env): DeliveryChannel[] {
  const apiKey = env.RESEND_API_KEY?.trim()
  const from = env.DIGEST_NOTIFICATION_FROM?.trim()
  const to = env.DIGEST_NOTIFICATION_TO?.trim().toLowerCase()
  if (!apiKey || !from || !to || !env.DIGEST_PUBLIC_URL) return []

  let origin: URL
  try {
    origin = new URL(env.DIGEST_PUBLIC_URL)
    if (origin.protocol !== 'https:') return []
  } catch {
    return []
  }

  return [{
    name: 'email',
    destination: to,
    message: (day) => JSON.stringify({
      from,
      to: [to],
      subject: `Your Digest for ${day} is ready`,
      text: `Open your edition: ${new URL(`/d/${day}`, origin)}\n\nManage daily notifications: ${new URL('/settings', origin)}`,
    }),
    async deliver(body, key) {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': key,
        },
        body,
        signal: AbortSignal.timeout(15_000),
      })
      if (!res.ok) throw new Error(`Email provider returned HTTP ${res.status}`)
    },
  }]
}

async function deliverEdition(env: Env, channel: DeliveryChannel, day: string, now: number) {
  const db = env.DB
  const row = await db.prepare('SELECT id FROM digests WHERE day = ? AND complete = 1').bind(day).first<{ id: number }>()
  if (!row) return

  await db.prepare(
    `INSERT INTO digest_deliveries (digest_id, channel, destination, request_body, provider_key, next_attempt_at, first_attempt_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(digest_id, channel, destination) DO NOTHING`,
  ).bind(row.id, channel.name, channel.destination, channel.message(day), `digest/${crypto.randomUUID()}`, now, now).run()

  // Reserve the attempt before sending. A terminated Worker leaves a retryable lease.
  const attempt = await db.prepare(
    `UPDATE digest_deliveries SET attempts = attempts + 1, next_attempt_at = ?
     WHERE digest_id = ? AND channel = ? AND destination = ? AND delivered_at IS NULL
       AND next_attempt_at <= ? AND first_attempt_at > ?
     RETURNING digest_id, request_body, provider_key, attempts`,
  ).bind(now + RETRY_INTERVAL, row.id, channel.name, channel.destination, now, now - RETRY_WINDOW).first<DeliveryAttempt>()
  if (!attempt) return

  await channel.deliver(attempt.request_body, attempt.provider_key)
  await db.prepare(
    `UPDATE digest_deliveries SET delivered_at = ? WHERE digest_id = ? AND channel = ? AND destination = ? AND attempts = ?`,
  ).bind(now, attempt.digest_id, channel.name, channel.destination, attempt.attempts).run()
}

async function tryDelivery(env: Env, channel: DeliveryChannel, day: string, now: number) {
  try {
    await deliverEdition(env, channel, day, now)
  } catch (e) {
    console.error(`[delivery] ${channel.name} for ${day} failed`, e)
  }
}

export async function deliverDigest(env: Env, edition: { day: string }, settings: Settings, now = Date.now()): Promise<void> {
  if (!settings.dailyNotification) return
  await Promise.all(channelsFromEnv(env).map((channel) => tryDelivery(env, channel, edition.day, now)))
}

export async function retryDigestNotifications(env: Env, settings: Settings, now: number): Promise<void> {
  if (!settings.dailyNotification) return
  await Promise.all(channelsFromEnv(env).map(async (channel) => {
    try {
      const { results } = await env.DB.prepare(
        `SELECT d.day FROM digest_deliveries l JOIN digests d ON l.digest_id = d.id
         WHERE l.channel = ? AND l.destination = ? AND l.delivered_at IS NULL
           AND l.next_attempt_at <= ? AND l.first_attempt_at > ? AND d.complete = 1 LIMIT 10`,
      ).bind(channel.name, channel.destination, now, now - RETRY_WINDOW).all<{ day: string }>()
      await Promise.all(results.map(({ day }) => tryDelivery(env, channel, day, now)))
    } catch (e) {
      console.error(`[delivery] could not load ${channel.name} retries`, e)
    }
  }))
}
