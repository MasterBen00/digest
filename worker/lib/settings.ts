import { DEFAULT_SETTINGS, type Settings } from '../../shared/types'
import { isValidTimeZone } from '../../shared/time'

/** Merges stored/partial settings over the defaults, dropping anything invalid. */
export function normaliseSettings(input: unknown): Settings {
  const o = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
  const s: Settings = { ...DEFAULT_SETTINGS, priorityTopics: [...DEFAULT_SETTINGS.priorityTopics] }
  if (typeof o.digestTime === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(o.digestTime)) s.digestTime = o.digestTime
  if (typeof o.timezone === 'string' && isValidTimeZone(o.timezone)) s.timezone = o.timezone
  if (Array.isArray(o.priorityTopics))
    s.priorityTopics = [...new Set(o.priorityTopics.filter((t): t is string => typeof t === 'string').map((t) => t.trim().slice(0, 40)).filter(Boolean))].slice(0, 12)
  if (o.summaryLength === 'short' || o.summaryLength === 'medium' || o.summaryLength === 'detailed') s.summaryLength = o.summaryLength
  if (o.language === 'en' || o.language === 'bn') s.language = o.language
  if (o.allowlistMode === 'open' || o.allowlistMode === 'strict') s.allowlistMode = o.allowlistMode
  s.dailyNotification = o.dailyNotification === true
  const days = (v: unknown, min: number, max: number, def: number) =>
    typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max ? v : def
  s.retentionNewsletterDays = days(o.retentionNewsletterDays, 1, 3650, s.retentionNewsletterDays)
  s.retentionDigestDays = days(o.retentionDigestDays, 1, 3650, s.retentionDigestDays)
  return s
}

/** Validates a settings update strictly (the UI shows the error). */
export function validateSettings(input: unknown): { value: Settings } | { error: string } {
  const o = (input && typeof input === 'object' ? input : null) as Record<string, unknown> | null
  if (!o) return { error: 'Expected an object' }
  if (typeof o.digestTime !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(o.digestTime)) return { error: 'Digest time must be HH:MM (24h)' }
  if (typeof o.timezone !== 'string' || !isValidTimeZone(o.timezone)) return { error: 'Unknown time zone' }
  if (o.dailyNotification !== undefined && typeof o.dailyNotification !== 'boolean') return { error: 'Daily notification must be on or off' }
  for (const k of ['retentionNewsletterDays', 'retentionDigestDays'] as const) {
    const v = o[k]
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 1 || v > 3650) return { error: 'Retention must be 1–3650 days' }
  }
  return { value: normaliseSettings(o) }
}

/** User text → safe FTS5 MATCH expression: every word becomes a quoted prefix term; "quoted phrases" stay phrases. */
export function toFtsQuery(input: string): string | null {
  const terms: string[] = []
  const re = /"([^"]+)"|([\p{L}\p{N}][\p{L}\p{N}\p{M}_'’.-]*)/gu
  for (const m of input.slice(0, 200).matchAll(re)) {
    if (m[1]) {
      const phrase = (m[1].match(/[\p{L}\p{N}\p{M}]+/gu) ?? []).join(' ')
      if (phrase) terms.push(`"${phrase}"`)
    } else if (m[2]) {
      const word = (m[2].match(/[\p{L}\p{N}\p{M}]+/gu) ?? []).join(' ')
      if (word) terms.push(word.includes(' ') ? `"${word}"` : `"${word}"*`)
    }
    if (terms.length >= 8) break
  }
  return terms.length ? terms.join(' ') : null
}
