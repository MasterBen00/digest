// Time-zone helpers built on Intl only (no date library), shared by Worker and client.

const dtfCache = new Map<string, Intl.DateTimeFormat>()
function dtf(timeZone: string): Intl.DateTimeFormat {
  let f = dtfCache.get(timeZone)
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
    dtfCache.set(timeZone, f)
  }
  return f
}

export function isValidTimeZone(tz: string): boolean {
  try {
    dtf(tz)
    return true
  } catch {
    return false
  }
}

interface Parts {
  year: number
  month: number
  day: number
  hour: number
  minute: number
  second: number
}

function zonedParts(ts: number, timeZone: string): Parts {
  const p: Record<string, number> = {}
  for (const { type, value } of dtf(timeZone).formatToParts(ts)) if (type !== 'literal') p[type] = Number(value)
  return { year: p.year!, month: p.month!, day: p.day!, hour: p.hour! % 24, minute: p.minute!, second: p.second! }
}

/** Offset of `timeZone` from UTC at instant `ts`, in ms (Dhaka → +6h). */
function offsetAt(ts: number, timeZone: string): number {
  const p = zonedParts(ts, timeZone)
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ts / 1000) * 1000
}

const pad = (n: number) => String(n).padStart(2, '0')

/** Local calendar day ("YYYY-MM-DD") of `ts` in `timeZone`. */
export function localDay(ts: number, timeZone: string): string {
  const p = zonedParts(ts, timeZone)
  return `${p.year}-${pad(p.month)}-${pad(p.day)}`
}

/** UTC instant of local wall-clock `day` + `hhmm` in `timeZone`. */
export function zonedTime(day: string, hhmm: string, timeZone: string): number {
  const [y, m, d] = day.split('-').map(Number)
  const [h, mi] = hhmm.split(':').map(Number)
  const guess = Date.UTC(y!, m! - 1, d!, h!, mi!)
  let ts = guess - offsetAt(guess, timeZone)
  // second pass settles DST edges
  ts = guess - offsetAt(ts, timeZone)
  return ts
}

export function addDays(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number)
  return new Date(Date.UTC(y!, m! - 1, d! + n)).toISOString().slice(0, 10)
}

export function isDay(s: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`))
}

export interface Edition {
  /** The edition's date: the local day whose morning briefing it is. */
  day: string
  /** When this edition is (or was) scheduled to be built. */
  scheduledAt: number
  /** Items received in [windowStart, windowEnd) belong to it. */
  windowStart: number
  windowEnd: number
}

/** The edition for `day`: everything received between the previous and this day's digest time. */
export function editionFor(day: string, digestTime: string, timeZone: string): Edition {
  const scheduledAt = zonedTime(day, digestTime, timeZone)
  return { day, scheduledAt, windowStart: zonedTime(addDays(day, -1), digestTime, timeZone), windowEnd: scheduledAt }
}

/** Today's edition (local date of `now`). Before its scheduled time, the window is cut at `now`. */
export function currentEdition(now: number, digestTime: string, timeZone: string): Edition & { due: boolean } {
  const e = editionFor(localDay(now, timeZone), digestTime, timeZone)
  const due = now >= e.scheduledAt
  return { ...e, windowEnd: due ? e.windowEnd : now, due }
}

/** Next time the digest will be built automatically. */
export function nextDigestAt(now: number, digestTime: string, timeZone: string): number {
  const today = localDay(now, timeZone)
  const t = zonedTime(today, digestTime, timeZone)
  return now < t ? t : zonedTime(addDays(today, 1), digestTime, timeZone)
}
