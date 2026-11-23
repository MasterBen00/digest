import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { dkimPassFor } from '../worker/lib/gmail'
import { keepHtml, MAX_HTML_BYTES, processEmail, sanitiseHtml } from '../worker/lib/message'

const fixture = (name: string) => processEmail(readFileSync(`test/fixtures/${name}`))

describe('processEmail (fixtures)', () => {
  it('cleans a direct HTML newsletter and reads its List-Id', async () => {
    const p = await fixture('01-signal-daily.eml')
    expect(p.kind).toBe('newsletter')
    expect(p.sender).toEqual({ address: 'hello@signaldaily.example', name: 'Signal Daily', listId: 'daily.signaldaily.example' })
    expect(p.forwarded).toBe(false)
    expect(p.text).toContain('Nimbus AI raised $400 million')
    expect(p.text).toContain('Shares of foundry and memory makers jumped')
    for (const junk of ['View this email', 'unsubscribe', 'Manage preferences', 'All rights reserved', 'Twitter', 'CloudDesk', 'Preview', 'doctype', 'Subscribe here'])
      expect(p.text.toLowerCase()).not.toContain(junk.toLowerCase())
    expect(p.links.map((l) => l.url)).toContain('https://markets.example.com/tessera-forecast')
    expect(p.links.every((l) => !l.url.includes('utm_'))).toBe(true)
    expect(p.html).toContain('<h2>')
  })

  it('handles quoted-printable multipart and prefers the richer HTML part', async () => {
    const p = await fixture('02-dev-weekly.eml')
    expect(p.text).toContain('Vue 3.6 makes Vapor mode stable')
    expect(p.text).not.toMatch(/About \| Archive|Unsubscribe|Read online/)
    expect(p.links).toHaveLength(5)
  })

  it('unwraps a manual Gmail "Fwd:" and detects the original sender', async () => {
    const p = await fixture('03-gmail-manual-forward.eml')
    expect(p.forwarded).toBe(true)
    expect(p.forwardedBy).toBe('owner.example@gmail.com')
    expect(p.sender.address).toBe('editor@dhakadispatch.example')
    expect(p.sender.name).toBe('The Dhaka Dispatch')
    expect(p.subject).toBe('The Dhaka Dispatch: Metro Line 5 opens, startup visas')
    expect(p.sentAt).toBe(Date.parse('Nov 23, 2026 5:45 AM'))
    expect(p.text.startsWith('# The Dhaka Dispatch')).toBe(true)
    expect(p.text).not.toMatch(/Forwarded message|owner\.example|View in browser|Unsubscribe/)
  })

  it('recognises Gmail auto-forwarding (original headers kept) and tidies "X from Y" names', async () => {
    const p = await fixture('04-gmail-autoforward.eml')
    expect(p.forwarded).toBe(true)
    expect(p.forwardedBy).toBe('owner.example@gmail.com')
    expect(p.sender).toEqual({ address: 'productnotes@substack.example', name: 'Product Notes', listId: 'productnotes.substack.example' })
    expect(p.text).not.toMatch(/Open in app|Restack|Unsubscribe|Start writing|Maya Chen/)
  })

  it('falls back to the text part for plain-text newsletters', async () => {
    const p = await fixture('05-plain-text.eml')
    expect(p.html).toBeNull()
    expect(p.text).toContain('JDK 27 early-access builds are available with the first preview of value classes')
    expect(p.text).not.toMatch(/unsubscribe/i)
    expect(p.links.map((l) => l.url)).toEqual(['https://jdk.example.net/27/', 'https://hibernate.example.org/migration/8'])
  })

  it('detects a Gmail forwarding confirmation with code, Google link and DKIM status', async () => {
    const p = await fixture('06-gmail-forwarding-confirmation.eml')
    expect(p.kind).toBe('forwarding-confirmation')
    expect(p.confirmation).toEqual({
      code: '482915736',
      link: 'https://mail-settings.google.com/mail/vf-%5BANGjdJ8example%5D-abc123def456',
      requester: 'owner.example@gmail.com',
      verified: true,
    })
  })

  it('never keeps a non-Google link from a spoofed confirmation', async () => {
    const raw =
      'From: forwarding-noreply@google.com\nTo: digest@baniamin.com\nSubject: (#123456789) Gmail Forwarding Confirmation - Receive Mail from evil@example.com\nMessage-ID: <x@y>\nContent-Type: text/plain\n\nConfirmation code: 123456789\nhttps://evil.example/phish\nhttps://google.com.evil.example/x\n'
    const p = await processEmail(raw)
    expect(p.confirmation?.link).toBeNull()
    expect(p.confirmation?.verified).toBe(false)
  })

  it('creates a stable message id when the header is missing', async () => {
    const raw = 'From: a@b.example\nSubject: hi\nContent-Type: text/plain\n\nHello there.'
    const [a, b] = await Promise.all([processEmail(raw), processEmail(raw)])
    expect(a.messageId).toMatch(/^<sha256-[0-9a-f]{64}@digest\.local>$/)
    expect(a.messageId).toBe(b.messageId)
  })
})

describe('sanitiseHtml', () => {
  it('removes scripts, handlers, javascript: URLs and <base>', () => {
    const out = sanitiseHtml(
      '<base href="https://evil/"><p onclick="x()">Hi</p><script>alert(1)</script><a href="javascript:alert(1)">x</a><iframe src="https://e"></iframe>',
    )
    expect(out).toBe('<p>Hi</p><a href="#">x</a>')
  })
})

describe('keepHtml', () => {
  it('keeps HTML under the byte limit, sanitised', () => {
    expect(keepHtml('<p onclick="x()">hi</p>')).toBe('<p>hi</p>')
    expect(keepHtml(undefined)).toBeNull()
  })
  it('measures UTF-8 bytes, not characters', () => {
    const bn = `<p>${'বাংলা'.repeat(Math.ceil(MAX_HTML_BYTES / 10))}</p>` // fewer chars than the limit, ~3x the bytes
    expect(bn.length).toBeLessThan(MAX_HTML_BYTES)
    expect(keepHtml(bn)).toBeNull()
  })
})

describe('dkimPassFor', () => {
  const ar = (value: string) => ({ key: 'authentication-results', value })
  it('trusts the topmost (receiving MX) header only', () => {
    expect(dkimPassFor([ar('mx.cloudflare.net; dkim=pass header.d=google.com header.s=x')], 'google.com')).toBe(true)
    // a forged "pass" below the MX's own "fail" must not count
    expect(
      dkimPassFor([ar('mx.cloudflare.net; dkim=fail header.d=evil.example'), ar('mx.cloudflare.net; dkim=pass header.d=google.com')], 'google.com'),
    ).toBe(false)
  })
  it('requires the domain to end there', () => {
    expect(dkimPassFor([ar('mx; dkim=pass header.d=mail.google.com; spf=pass')], 'google.com')).toBe(true)
    expect(dkimPassFor([ar('mx; dkim=pass header.d=google.com.evil.example')], 'google.com')).toBe(false)
  })
})
