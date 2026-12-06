import { afterEach, expect, it, vi } from 'vitest'
import { fakeD1 } from './helpers/fake-d1'
import { DEFAULT_SETTINGS } from '../shared/types'
import { deliverDigest, latestEmailDelivery } from '../worker/delivery'

afterEach(() => vi.unstubAllGlobals())

it('sends only completed, opted-in editions and deduplicates concurrent or repeated builds', async () => {
  const db = fakeD1()
  const env = {
    DB: db, RESEND_API_KEY: 'test', DIGEST_NOTIFICATION_FROM: 'digest@example.com',
    DIGEST_NOTIFICATION_TO: 'reader@example.com', DIGEST_PUBLIC_URL: 'https://digest.example.com',
  } as unknown as Env
  const optedIn = { ...DEFAULT_SETTINGS, dailyNotification: true }
  db.raw.exec(`INSERT INTO digests (day, created_at, updated_at, window_start, window_end, complete, content_json)
    VALUES ('2026-12-05', 0, 0, 0, 1, 0, '{}')`)
  const send = vi.fn().mockResolvedValue(new Response('{}', { status: 200 }))
  vi.stubGlobal('fetch', send)
  await deliverDigest(env, { day: '2026-12-05' }, optedIn)
  db.raw.exec('UPDATE digests SET complete = 1')
  await deliverDigest(env, { day: '2026-12-05' }, DEFAULT_SETTINGS)
  expect(send).not.toHaveBeenCalled()
  await Promise.all([deliverDigest(env, { day: '2026-12-05' }, optedIn), deliverDigest(env, { day: '2026-12-05' }, optedIn)])
  await deliverDigest(env, { day: '2026-12-05' }, optedIn)
  expect(send).toHaveBeenCalledTimes(1)
  expect(JSON.parse(send.mock.calls[0][1].body).text).toContain('https://digest.example.com/d/2026-12-05')
})

it('retries with the same provider key and body after a failed attempt', async () => {
  const db = fakeD1()
  const env = {
    DB: db, RESEND_API_KEY: 'test', DIGEST_NOTIFICATION_FROM: 'digest@example.com',
    DIGEST_NOTIFICATION_TO: 'reader@example.com', DIGEST_PUBLIC_URL: 'https://digest.example.com',
  } as unknown as Env
  db.raw.exec(`INSERT INTO digests (day, created_at, updated_at, window_start, window_end, complete, content_json)
    VALUES ('2026-12-05', 0, 0, 0, 1, 1, '{}')`)
  const send = vi.fn()
    .mockResolvedValueOnce(new Response('{}', { status: 503 }))
    .mockResolvedValueOnce(new Response('{}', { status: 200 }))
  vi.stubGlobal('fetch', send)
  const settings = { ...DEFAULT_SETTINGS, dailyNotification: true }
  const now = Date.now()
  expect(await latestEmailDelivery(env, now)).toBeNull()
  await deliverDigest(env, { day: '2026-12-05' }, settings, now)
  expect(await latestEmailDelivery(env, now)).toEqual({
    day: '2026-12-05', state: 'pending', attempts: 1, acceptedAt: null, retryAt: now + 900_000,
  })
  expect(await latestEmailDelivery(env, now + 23 * 60 * 60_000)).toMatchObject({ state: 'expired', retryAt: null })
  await deliverDigest(env, { day: '2026-12-05' }, settings, now + 1000)
  await deliverDigest(env, { day: '2026-12-05' }, settings, now + 900_000)
  expect(send).toHaveBeenCalledTimes(2)
  expect(send.mock.calls[1][1]).toMatchObject({ body: send.mock.calls[0][1].body, headers: send.mock.calls[0][1].headers })
  expect(await latestEmailDelivery(env, now + 900_000)).toEqual({
    day: '2026-12-05', state: 'accepted', attempts: 2, acceptedAt: now + 900_000, retryAt: null,
  })
  expect(await latestEmailDelivery({ ...env, DIGEST_NOTIFICATION_TO: 'other@example.com' })).toBeNull()
});
