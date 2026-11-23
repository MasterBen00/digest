// Gmail "forwarding confirmation" emails.
//
// When you add digest@… as a forwarding address in Gmail, Google emails that address a
// confirmation code and link. Nobody reads that inbox, so the app surfaces them in the UI.

export const GMAIL_FORWARDING_SENDER = 'forwarding-noreply@google.com'

export interface ForwardingConfirmation {
  code: string | null
  link: string | null
  requester: string | null
}

export function isForwardingConfirmation(fromAddress: string | null | undefined, subject: string): boolean {
  return fromAddress?.toLowerCase() === GMAIL_FORWARDING_SENDER || /gmail forwarding confirmation/i.test(subject)
}

/** Only Google URLs are kept, so a spoofed confirmation can't plant a link to elsewhere. */
function googleLink(text: string): string | null {
  for (const m of text.matchAll(/https:\/\/[^\s<>"')\]]+/g)) {
    try {
      const u = new URL(m[0])
      if (u.protocol === 'https:' && (u.hostname === 'google.com' || u.hostname.endsWith('.google.com'))) return u.toString()
    } catch {
      /* skip */
    }
  }
  return null
}

export function parseForwardingConfirmation(subject: string, body: string): ForwardingConfirmation {
  const code = subject.match(/\(#(\d{6,12})\)/)?.[1] ?? body.match(/confirmation code:?\s*(\d{6,12})/i)?.[1] ?? null
  const requester =
    subject.match(/receive mail from\s+([\w.+'-]+@[\w-]+(?:\.[\w-]+)+)/i)?.[1] ??
    body.match(/([\w.+'-]+@[\w-]+(?:\.[\w-]+)+)\s+has requested to automatically forward/i)?.[1] ??
    null
  return { code, link: googleLink(body), requester: requester?.toLowerCase() ?? null }
}

/**
 * True when the receiving server's Authentication-Results reports a DKIM pass for `domain`.
 * Only the topmost such header counts: our MX (Cloudflare) prepends its own, and anything
 * below it arrived with the message, so a sender could simply write "dkim=pass" there.
 */
export function dkimPassFor(headers: { key: string; value: string }[], domain: string): boolean {
  const d = domain.replace(/\./g, '\\.')
  // The domain must end there: google.com or mail.google.com, not google.com.evil.example.
  const re = new RegExp(`dkim=pass[^;]*header\\.(d=|i=@)([\\w-]+\\.)*${d}(?=[\\s;)]|$)`, 'i')
  const top = headers.find((h) => h.key === 'authentication-results' || h.key === 'arc-authentication-results')
  return !!top && re.test(top.value)
}
