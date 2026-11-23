// Forwarded emails.
//
// Two shapes reach us:
//  1. Gmail *auto-forwarding* (filter → forward): the original message arrives intact
//     (original From, Subject, List-Id) plus X-Forwarded-For / X-Forwarded-To headers.
//  2. A *manual* forward ("Fwd: …"): the forwarder is the From, and the original sender,
//     date and subject sit in a "---------- Forwarded message ---------" block in the body.

export interface Address {
  name: string
  address: string
}

export interface Unwrapped {
  /** The original message's body (the forward header block and anything above it removed). */
  body: string
  from: Address | null
  subject: string | null
  date: number | null
}

const MARKERS = [
  /^-{2,}\s*Forwarded message\s*-{2,}$/im, // Gmail
  /^Begin forwarded message:?$/im, // Apple Mail
  /^-{2,}\s*Original Message\s*-{2,}$/im, // Outlook
  /^-{2,}\s*Forwarded by .*$/im,
]

export const FWD_SUBJECT = /^\s*((fwd?|fw)\s*:\s*|\[fwd?:\s*)+/i

export function stripFwdPrefix(subject: string): string {
  const s = subject.replace(FWD_SUBJECT, '')
  return (/^\s*\[fwd?:/i.test(subject) ? s.replace(/\]\s*$/, '') : s).trim()
}

/** Parses "Name <a@b.c>", "<a@b.c>", "a@b.c" or "Name a@b.c". */
export function parseAddress(raw: string): Address | null {
  const s = raw.replace(/\*/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').trim()
  const m = s.match(/^(.*?)\s*<\s*([^<>\s]+@[^<>\s]+)\s*>/) ?? s.match(/^(.*?)\s*\(?\b([\w.+'-]+@[\w-]+(?:\.[\w-]+)+)\)?\s*$/)
  if (!m) return null
  const name = m[1]!.replace(/^["'\s]+|["'\s]+$/g, '').trim()
  return { name, address: m[2]!.toLowerCase() }
}

function parseLooseDate(s: string): number | null {
  const t = Date.parse(s.replace(/\bat\b/i, '').replace(/\s+/g, ' ').trim())
  return Number.isNaN(t) ? null : t
}

/**
 * Looks for a forwarded-message block in `body` (markdown or plain text).
 * Returns null when the body is not a forward.
 */
export function unwrapForward(body: string): Unwrapped | null {
  let idx = -1
  let markerLen = 0
  for (const re of MARKERS) {
    const m = re.exec(body)
    if (m && (idx === -1 || m.index < idx)) {
      idx = m.index
      markerLen = m[0].length
    }
  }
  if (idx === -1) return null

  const after = body.slice(idx + markerLen).replace(/^\s*\n/, '')
  const lines = after.split('\n')
  let from: Address | null = null
  let subject: string | null = null
  let date: number | null = null
  let i = 0
  let headerLines = 0
  for (; i < lines.length; i++) {
    const line = lines[i]!.replace(/^>\s?/, '').trim()
    if (!line) {
      if (headerLines > 0) break
      continue
    }
    const h = line.match(/^\**(From|Date|Sent|Subject|To|Cc|Reply-To)\**\s*:\s*\**\s*(.*)$/i)
    if (!h) break
    headerLines++
    const key = h[1]!.toLowerCase()
    const value = h[2]!.trim()
    if (key === 'from') from = parseAddress(value)
    else if (key === 'subject') subject = value
    else if (key === 'date' || key === 'sent') date = parseLooseDate(value)
  }
  if (!headerLines) return null
  return { body: lines.slice(i).join('\n').trim(), from, subject, date }
}

/** First address in an X-Forwarded-For style header ("me@gmail.com digest@baniamin.com"). */
export function forwardedByHeader(headers: { key: string; value: string }[]): string | null {
  const h = headers.find((x) => x.key === 'x-forwarded-for') ?? headers.find((x) => x.key === 'x-forwarded-to')
  if (!h) return null
  const m = h.value.match(/[\w.+'-]+@[\w-]+(?:\.[\w-]+)+/)
  return m ? m[0].toLowerCase() : null
}
