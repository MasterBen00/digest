// Helpers around model I/O: chunking long texts and parsing (sloppy) JSON replies.

import type { ItemSummary, LinkRef, SummaryLength, TopStory } from '../../shared/types'

/** ~4 chars per token → ~4k tokens per chunk keeps prompts cheap and well inside every model's window. */
export const CHUNK_CHARS = 16_000
/** At most this many chunks per newsletter (~16k tokens); the rest is cut. Bounds the daily Neurons. */
export const MAX_CHUNKS = 4

/** Splits on paragraph boundaries (then lines, then hard cuts) into chunks of ≤ maxChars. */
export function chunkText(text: string, maxChars = CHUNK_CHARS, maxChunks = MAX_CHUNKS): { chunks: string[]; truncated: boolean } {
  const chunks: string[] = []
  let cur = ''
  const push = () => {
    if (cur.trim()) chunks.push(cur.trim())
    cur = ''
  }
  const pieces = text.split(/\n{2,}/).flatMap((p) => {
    if (p.length <= maxChars) return [p]
    const parts: string[] = []
    for (let i = 0; i < p.length; i += maxChars) parts.push(p.slice(i, i + maxChars))
    return parts
  })
  for (const p of pieces) {
    if (cur && cur.length + p.length + 2 > maxChars) push()
    cur = cur ? `${cur}\n\n${p}` : p
  }
  push()
  return { chunks: chunks.slice(0, maxChunks), truncated: chunks.length > maxChunks }
}

/** Extracts the first JSON object from a model reply (handles ```json fences and chatter). */
export function parseModelJson(reply: unknown): Record<string, unknown> {
  if (reply && typeof reply === 'object') return reply as Record<string, unknown>
  const s = String(reply ?? '')
    .replace(/<think>[\s\S]*?<\/think>/g, '')
    .replace(/```(?:json)?/gi, '')
  const start = s.indexOf('{')
  if (start === -1) throw new Error('Model reply has no JSON object')
  let depth = 0
  let inStr = false
  let esc = false
  for (let i = start; i < s.length; i++) {
    const ch = s[i]
    if (inStr) {
      if (esc) esc = false
      else if (ch === '\\') esc = true
      else if (ch === '"') inStr = false
      continue
    }
    if (ch === '"') inStr = true
    else if (ch === '{') depth++
    else if (ch === '}' && --depth === 0) {
      const candidate = s.slice(start, i + 1)
      try {
        return JSON.parse(candidate)
      } catch {
        return JSON.parse(candidate.replace(/,\s*([}\]])/g, '$1')) // trailing commas
      }
    }
  }
  throw new Error('Model reply has an unterminated JSON object')
}

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '')

export function bulletCount(length: SummaryLength): { min: number; max: number } {
  return length === 'short' ? { min: 3, max: 3 } : length === 'detailed' ? { min: 5, max: 6 } : { min: 3, max: 5 }
}

/**
 * Validates a per-newsletter summary. Links come back as numbers into `links`, so the
 * summary can only ever point at URLs that were really in the email.
 */
export function toItemSummary(raw: Record<string, unknown>, links: LinkRef[], length: SummaryLength): ItemSummary {
  const { max } = bulletCount(length)
  const tldr = str(raw.tldr ?? raw.tl_dr ?? raw.summary, 400)
  const bullets = (Array.isArray(raw.bullets) ? raw.bullets : Array.isArray(raw.takeaways) ? raw.takeaways : [])
    .map((b) => str(b, 400).replace(/^[-•*]\s*/, ''))
    .filter(Boolean)
    .slice(0, Math.max(max, 6))
  if (!tldr && !bullets.length) throw new Error('Summary is empty')
  const tags = [...new Set((Array.isArray(raw.tags) ? raw.tags : []).map((t) => str(t, 40).toLowerCase()).filter(Boolean))].slice(0, 5)
  const picked: LinkRef[] = []
  for (const v of Array.isArray(raw.links) ? raw.links : []) {
    const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v.replace(/\D/g, '')) : Number((v as { n?: unknown })?.n)
    const link = Number.isInteger(n) ? links[n - 1] : undefined
    if (link && !picked.includes(link)) picked.push(link)
    if (picked.length >= 5) break
  }
  return { tldr: tldr || bullets[0]!, bullets: bullets.length ? bullets : [tldr], tags, links: picked }
}

/** Validates the digest intro reply against the item ids that exist. */
export function toIntro(raw: Record<string, unknown>, validIds: Set<number>): { intro: string; topStories: TopStory[] } {
  const intro = str(raw.intro, 900)
  const topStories: TopStory[] = []
  for (const s of Array.isArray(raw.top_stories ?? raw.topStories) ? ((raw.top_stories ?? raw.topStories) as unknown[]) : []) {
    const o = (s ?? {}) as Record<string, unknown>
    const ids = (Array.isArray(o.items ?? o.item_ids) ? ((o.items ?? o.item_ids) as unknown[]) : [])
      .map((x) => Number(x))
      .filter((x) => validIds.has(x))
    const title = str(o.title, 140)
    if (!title || !ids.length) continue
    topStories.push({ title, summary: str(o.summary, 500), itemIds: [...new Set(ids)] })
    if (topStories.length >= 5) break
  }
  if (!intro) throw new Error('Intro is empty')
  return { intro, topStories }
}

/** Retries `fn` with exponential backoff (for transient Workers AI errors / capacity). */
export async function withRetry<T>(fn: () => Promise<T>, attempts = 3, baseMs = 800, sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))): Promise<T> {
  let last: unknown
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn()
    } catch (e) {
      last = e
      if (i < attempts - 1) await sleep(baseMs * 2 ** i)
    }
  }
  throw last
}
