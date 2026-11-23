// Raw MIME email → everything we store about it. Pure (no bindings), so it is unit-tested.

import PostalMime from 'postal-mime'
import type { LinkRef } from '../../shared/types'
import { extractLinks, htmlToMarkdown, stripBoilerplate, textToMarkdown, wordCount } from './clean'
import { forwardedByHeader, FWD_SUBJECT, stripFwdPrefix, unwrapForward, type Address } from './forward'
import { dkimPassFor, isForwardingConfirmation, parseForwardingConfirmation, type ForwardingConfirmation } from './gmail'
import { detectSender, type Sender } from './sender'

/** Original HTML above this size isn't kept (D1 rows max out at 2 MB; most newsletters are 50–300 KB). */
export const MAX_HTML_BYTES = 900_000

export interface ProcessedEmail {
  kind: 'newsletter' | 'forwarding-confirmation'
  messageId: string
  subject: string
  sentAt: number | null
  sender: Sender
  /** true for Gmail auto-forwards and manual "Fwd:" forwards. */
  forwarded: boolean
  forwardedBy: string | null
  text: string
  links: LinkRef[]
  wordCount: number
  /** Sanitised original HTML (scripts/handlers removed) for the sandboxed "original" view. */
  html: string | null
  confirmation: (ForwardingConfirmation & { verified: boolean }) | null
}

function mailbox(a: unknown): Address | null {
  const x = a as { address?: string; name?: string; group?: { address: string; name: string }[] } | undefined
  if (!x) return null
  if (x.address) return { name: x.name ?? '', address: x.address.toLowerCase() }
  const g = x.group?.[0]
  return g ? { name: g.name ?? '', address: g.address.toLowerCase() } : null
}

/**
 * Defence in depth for the original-HTML view (it is rendered in a sandboxed iframe without
 * allow-scripts anyway): drop scripts, inline handlers, javascript: URLs and <base>/<meta refresh>.
 */
export function sanitiseHtml(html: string): string {
  return html
    .replace(/<script\b[\s\S]*?<\/script\s*>/gi, '')
    .replace(/<(iframe|object|embed|frame|frameset|applet)\b[\s\S]*?(<\/\1\s*>|\/>)/gi, '')
    .replace(/<(base|meta\s+http-equiv)[^>]*>/gi, '')
    .replace(/\s+on[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(href|src|action|formaction)\s*=\s*(["']?)\s*(javascript|vbscript|data):[^"'\s>]*\2/gi, '$1="#"')
}

/**
 * Sanitised HTML if it fits, else null. Measured in UTF-8 bytes, not UTF-16 chars: a
 * Bengali newsletter is ~3 bytes per char, and an oversized value makes the whole
 * ingest batch (HTML + search index) fail in D1.
 */
export function keepHtml(raw: string | undefined | null): string | null {
  if (!raw) return null
  const html = sanitiseHtml(raw)
  return new TextEncoder().encode(html).byteLength <= MAX_HTML_BYTES ? html : null
}

async function sha256Hex(data: ArrayBuffer | Uint8Array | string): Promise<string> {
  const buf = typeof data === 'string' ? new TextEncoder().encode(data) : data
  const hash = await crypto.subtle.digest('SHA-256', buf as BufferSource)
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

export async function processEmail(raw: ArrayBuffer | Uint8Array | string): Promise<ProcessedEmail> {
  const email = await PostalMime.parse(raw)
  const headers = email.headers ?? []
  const header = (k: string) => headers.find((h) => h.key === k)?.value ?? null
  const from = mailbox(email.from)
  const rawSubject = (email.subject ?? '').trim()
  const messageId = (email.messageId?.trim() || `<sha256-${await sha256Hex(raw)}@digest.local>`).slice(0, 300)
  const sentAt = email.date ? Date.parse(email.date) || null : null

  const htmlMd = email.html ? htmlToMarkdown(email.html) : ''
  const textMd = email.text ? textToMarkdown(email.text) : ''
  // Prefer the HTML part; fall back to text when the HTML has almost no words (image-only mails).
  let body = htmlMd && (wordCount(htmlMd) >= 20 || !textMd) ? htmlMd : textMd || htmlMd

  // Gmail forwarding confirmation: keep it out of the newsletter flow.
  if (isForwardingConfirmation(from?.address, rawSubject)) {
    const plain = `${email.text ?? ''}\n${body}\n${email.html ?? ''}`
    return {
      kind: 'forwarding-confirmation',
      messageId,
      subject: rawSubject,
      sentAt,
      sender: detectSender({ from }),
      forwarded: false,
      forwardedBy: null,
      text: body,
      links: [],
      wordCount: wordCount(body),
      html: null,
      confirmation: { ...parseForwardingConfirmation(rawSubject, plain), verified: dkimPassFor(headers, 'google.com') },
    }
  }

  // Manual forwards ("Fwd: …"): pull the original sender/subject out of the body.
  let original: Address | null = null
  let subject = rawSubject
  let forwardedBy = forwardedByHeader(headers)
  let forwarded = forwardedBy !== null
  let date = sentAt
  const looksForwarded = FWD_SUBJECT.test(rawSubject)
  const unwrapped = unwrapForward(body)
  if (unwrapped && (looksForwarded || unwrapped.from)) {
    forwarded = true
    forwardedBy = from?.address ?? forwardedBy
    original = unwrapped.from
    subject = unwrapped.subject ? stripFwdPrefix(unwrapped.subject) : stripFwdPrefix(rawSubject)
    date = unwrapped.date ?? sentAt
    body = unwrapped.body
  } else if (looksForwarded) {
    subject = stripFwdPrefix(rawSubject)
  }

  const text = stripBoilerplate(body)
  const html = keepHtml(email.html)
  return {
    kind: 'newsletter',
    messageId,
    subject: subject || '(no subject)',
    sentAt: date,
    sender: detectSender({ from, original, listIdHeader: header('list-id') }),
    forwarded,
    forwardedBy,
    text,
    links: extractLinks(text),
    wordCount: wordCount(text),
    html,
    confirmation: null,
  }
}
