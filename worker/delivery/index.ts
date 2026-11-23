// Digest delivery channels. Today the web page is the only channel: it reads digests
// straight from D1, so nothing is pushed. To add email/Telegram later, implement
// `DeliveryChannel` and return it from `channelsFromEnv` when its secrets are set.

import type { DigestContent, NewsletterCard } from '../../shared/types'

export interface DeliverableDigest {
  id: number
  day: string
  content: DigestContent
  items: NewsletterCard[]
}

export interface DeliveryChannel {
  name: string
  deliver(digest: DeliverableDigest, env: Env): Promise<void>
}

/** The private web page. Nothing to push; kept as a channel so the list is never empty. */
const webChannel: DeliveryChannel = {
  name: 'web',
  async deliver() {},
}

export function channelsFromEnv(_env: Env): DeliveryChannel[] {
  // e.g. if (env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID) channels.push(telegramChannel)
  return [webChannel]
}

/** Delivers to every channel; one failing channel never blocks the others or the digest. */
export async function deliverDigest(env: Env, digest: DeliverableDigest): Promise<void> {
  await Promise.allSettled(
    channelsFromEnv(env).map((c) =>
      c.deliver(digest, env).catch((e) => {
        console.error(`[delivery] ${c.name} failed`, e)
      }),
    ),
  )
}
