import { ref } from 'vue'

/** The digest's time zone (from Settings), so dates read the same as the briefing. */
export const displayTz = ref('Asia/Dhaka')

const fmt = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-GB', { timeZone: displayTz.value, ...o })

export const formatTime = (ts: number) => fmt({ hour: '2-digit', minute: '2-digit', hour12: false }).format(ts)
export const formatDateTime = (ts: number) => fmt({ day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false }).format(ts)

/** "2026-11-23" → "Monday, 23 November" (or with the year when not this year). */
export function formatDay(day: string, opts: { weekday?: boolean; year?: boolean } = {}): string {
  const d = Date.parse(`${day}T12:00:00Z`)
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'UTC',
    weekday: opts.weekday === false ? undefined : 'long',
    day: 'numeric',
    month: 'long',
    year: opts.year ? 'numeric' : undefined,
  }).format(d)
}

export function shortDay(day: string): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' }).format(Date.parse(`${day}T12:00:00Z`))
}

const rtf = new Intl.RelativeTimeFormat('en', { numeric: 'auto' })
export function timeAgo(ts: number, now = Date.now()): string {
  const s = Math.round((ts - now) / 1000)
  if (Math.abs(s) < 45) return 'just now'
  const m = Math.round(s / 60)
  if (Math.abs(m) < 60) return rtf.format(m, 'minute')
  const h = Math.round(m / 60)
  if (Math.abs(h) < 24) return rtf.format(h, 'hour')
  return rtf.format(Math.round(h / 24), 'day')
}

export function readingMinutes(words: number): number {
  return Math.max(1, Math.round(words / 230))
}

export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}
