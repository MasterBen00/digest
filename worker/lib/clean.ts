// Newsletter HTML/text → clean, readable Markdown-ish text.
//
// Output format (also understood by the client renderer and the summariser):
//   blocks separated by a blank line; "# ", "## ", "### " headings; "- " list items;
//   "> " quotes; inline links as [text](https://url). Nothing else (no images, no HTML).

import { parse, type HTMLElement, type Node } from 'node-html-parser'
import type { LinkRef } from '../../shared/types'

const SKIP_TAGS = new Set([
  'head', 'style', 'script', 'noscript', 'title', 'meta', 'link', 'img', 'svg', 'video', 'audio', 'picture',
  'source', 'iframe', 'object', 'embed', 'form', 'input', 'button', 'select', 'textarea', 'map', 'area', 'template',
])
const BLOCK_TAGS = new Set([
  'p', 'div', 'section', 'article', 'header', 'footer', 'main', 'aside', 'nav', 'center', 'table', 'tbody', 'thead',
  'tfoot', 'tr', 'td', 'th', 'ul', 'ol', 'dl', 'dt', 'dd', 'figure', 'figcaption', 'address', 'pre', 'body', 'html',
])
const HIDDEN_STYLE = /(display\s*:\s*none|visibility\s*:\s*hidden|max-height\s*:\s*0(px)?\s*(;|$)|mso-hide\s*:\s*all|opacity\s*:\s*0(\.0+)?\s*(;|$))/i

/** Invisible characters newsletters use to pad the inbox preview text. */
const INVISIBLE = /[­͏؜ᅟᅠ឴឵᠎​-‏‪-‮⁠-⁤⁪-⁯ㅤ﻿ﾠ]/g

/** Tracking parameters removed from every link. */
const TRACKING_PARAMS = /^(utm_[a-z_]+|mc_cid|mc_eid|_hsenc|_hsmi|mkt_tok|ck_subscriber_id|vero_id|vero_conv|oly_anon_id|oly_enc_id|rb_clickid|s_cid|__s|ss_source|ss_campaign_id|ss_email_id)$/i

export function cleanUrl(href: string): string | null {
  let u: URL
  try {
    u = new URL(href.trim())
  } catch {
    return null
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null
  for (const k of [...u.searchParams.keys()]) if (TRACKING_PARAMS.test(k)) u.searchParams.delete(k)
  return u.toString()
}

// ---------------------------------------------------------------------------
// HTML → raw markdown (no boilerplate filtering yet)

function isHidden(el: HTMLElement): boolean {
  if (el.hasAttribute('hidden') || el.getAttribute('aria-hidden') === 'true') return true
  const style = el.getAttribute('style')
  if (style && HIDDEN_STYLE.test(style)) return true
  const cls = el.getAttribute('class')
  return !!cls && /\b(preheader|preview-?text|hidden-?preheader)\b/i.test(cls)
}

const escText = (s: string) => s.replace(/[[\]]/g, (c) => (c === '[' ? '(' : ')'))
const escUrl = (s: string) => s.replace(/\(/g, '%28').replace(/\)/g, '%29').replace(/\s/g, '%20')

function inlineText(node: Node, out: string[], inPre = false): void {
  if (node.nodeType === 3) {
    const t = node.text.replace(INVISIBLE, '')
    out.push(inPre ? t : t.replace(/\s+/g, ' '))
    return
  }
  if (node.nodeType !== 1) return
  const el = node as HTMLElement
  const tag = el.rawTagName?.toLowerCase() ?? ''
  if (SKIP_TAGS.has(tag) || isHidden(el)) return

  switch (tag) {
    case 'br':
      out.push('\n')
      return
    case 'hr':
      out.push('\n\n')
      return
    case 'a': {
      const parts: string[] = []
      for (const c of el.childNodes) inlineText(c, parts)
      const text = parts.join('').replace(/\s+/g, ' ').trim()
      const href = el.getAttribute('href') ?? ''
      if (/^mailto:/i.test(href)) {
        out.push(text)
        return
      }
      const url = cleanUrl(href)
      if (!text) return // image-only link (banner, tracking): drop
      out.push(url ? `[${escText(text)}](${escUrl(url)})` : text)
      return
    }
    case 'h1':
    case 'h2':
    case 'h3':
    case 'h4':
    case 'h5':
    case 'h6': {
      const level = Math.min(3, Number(tag[1]))
      const parts: string[] = []
      for (const c of el.childNodes) inlineText(c, parts)
      const text = parts.join('').replace(/\s+/g, ' ').trim()
      if (text) out.push(`\n\n${'#'.repeat(level)} ${text}\n\n`)
      return
    }
    case 'li': {
      const parts: string[] = []
      for (const c of el.childNodes) inlineText(c, parts)
      const text = parts.join('').replace(/\n{2,}/g, '\n').replace(/[ \t]+/g, ' ').trim()
      if (text) out.push(`\n- ${text.replace(/\n/g, ' ')}\n`)
      return
    }
    case 'blockquote': {
      const parts: string[] = []
      for (const c of el.childNodes) inlineText(c, parts)
      const text = normalise(parts.join(''))
      if (text) out.push(`\n\n${text.split('\n').filter(Boolean).map((l) => `> ${l}`).join('\n')}\n\n`)
      return
    }
  }

  const block = BLOCK_TAGS.has(tag)
  if (block) out.push('\n\n')
  for (const c of el.childNodes) inlineText(c, out, inPre || tag === 'pre')
  if (block) out.push('\n\n')
}

/** Tidy whitespace: trim lines, collapse blank runs, drop empty "- " items. */
function normalise(s: string): string {
  return s
    .replace(INVISIBLE, '')
    .replace(/ /g, ' ')
    .split('\n')
    .map((l) => l.replace(/[ \t]+/g, ' ').trim())
    .filter((l) => l !== '-' && l !== '>')
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/^(- .*)\n\n(?=- )/gm, '$1\n') // consecutive list items stay one block
    .trim()
}

export function htmlToMarkdown(html: string): string {
  html = html.replace(/<!doctype[^>]*>/gi, '').replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, '')
  const root = parse(html, { comment: false, blockTextElements: { script: false, style: false, noscript: false, pre: true } })
  const out: string[] = []
  inlineText(root, out)
  return normalise(out.join(''))
}

/** Plain-text parts: normalise whitespace, turn "text <https://url>" into links. */
export function textToMarkdown(text: string): string {
  const withLinks = text
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]*<(https?:\/\/[^\s>]+)>/g, (_m, url: string) => {
      const u = cleanUrl(url)
      return u ? ` [${escText(new URL(u).hostname)}](${escUrl(u)})` : ''
    })
    .replace(/(^|\s)(https?:\/\/[^\s<>()]+)/g, (m, pre: string, url: string) => {
      const u = cleanUrl(url)
      return u ? `${pre}[${escText(new URL(u).hostname)}](${escUrl(u)})` : m
    })
  // keep paragraph breaks; join hard-wrapped lines inside a paragraph
  const paras = withLinks.split(/\n\s*\n/).map((p) =>
    p
      .split('\n')
      .map((l) => l.trim())
      .reduce((acc, l) => (acc && !/^([-*•]\s|>|#)/.test(l) ? `${acc} ${l}` : acc ? `${acc}\n${l}` : l), ''),
  )
  return normalise(paras.join('\n\n').replace(/^[*•]\s/gm, '- '))
}

// ---------------------------------------------------------------------------
// Boilerplate stripping

const LINK_RE = /\[([^\]]*)\]\((https?:[^)\s]+)\)/g
const stripLinks = (s: string) => s.replace(LINK_RE, '$1')

/** Blocks that are removed wherever they appear. */
const BOILERPLATE: RegExp[] = [
  /\bview (this )?(e-?mail|newsletter|post|issue)? ?(in|on) (your |a |the )?(web )?browser\b/i,
  /\b(read|view) (it |this )?(online|on the web|in (the )?app)\b/i,
  /\b(open|read) in app\b/i,
  /\btrouble (viewing|reading)\b/i,
  /\bhaving trouble\b.*\b(email|view)/i,
  /\bunsubscribe\b/i,
  /\b(manage|update|change) (your )?(email |subscription |notification )?(preferences|settings|subscriptions?|profile)\b/i,
  /\byou('| a)re (receiving|getting) this\b/i,
  /\byou received this\b/i,
  /\b(this|the) (e-?mail|message|newsletter) was sent (to|by)\b/i,
  /\bno longer (wish|want) to receive\b/i,
  /\bopt[- ]out\b/i,
  /\bwas this (email |newsletter )?forwarded to you\b/i,
  /\bforwarded this (email|newsletter)\?/i,
  /\badd (us|.{1,40}) to your (address book|contacts|safe senders)\b/i,
  /\ball rights reserved\b/i,
  /^(©|\(c\)|copyright)\s*\d{4}/i,
  /\bpowered by (mailchimp|beehiiv|substack|convertkit|kit|buttondown|ghost|sendgrid|mailerlite|hubspot)\b/i,
  /^(like|comment|restack|share|reply)(\s*[·|•]?\s*(like|comment|restack|share|reply))*\s*$/i,
  /^(follow us|connect with us|find us) on\b/i,
  /^privacy policy\b|\bprivacy policy$/i,
  /^(sponsored|advertisement)$/i,
]

const SPONSOR_LABEL = /^(sponsored|sponsor|advertisement|ad|paid partnership|presented by .{1,40}|together with .{1,40}|a message from (our sponsor|.{1,40})|from our sponsors?|today'?s sponsor)$/i

/** A footer starts here: everything after it is dropped (only in the back part of the email). */
const FOOTER_START = [
  /\bunsubscribe\b/i,
  /\byou('| a)re (receiving|getting) this\b/i,
  /\b(this|the) (e-?mail|message|newsletter) was sent to\b/i,
  /\b(manage|update) (your )?(email )?(preferences|subscription)\b/i,
  /\bno longer (wish|want) to receive\b/i,
]

const SOCIAL_HOSTS = /(^|\.)(twitter|x|facebook|instagram|linkedin|youtube|tiktok|threads|pinterest|bsky|mastodon|reddit|whatsapp|telegram|t)\.(com|net|me|app|social)$/i

function linksIn(block: string): { text: string; url: string }[] {
  return [...block.matchAll(LINK_RE)].map((m) => ({ text: m[1]!, url: m[2]! }))
}

/** A row of navigation / social links ("Twitter | LinkedIn | Website") with no prose. */
function isLinkBar(block: string): boolean {
  const links = linksIn(block)
  if (!links.length) return false
  const rest = block.replace(LINK_RE, '').replace(/[\s|·•,/–—-]+/g, '')
  const allSocial = links.every((l) => {
    try {
      return SOCIAL_HOSTS.test(new URL(l.url).hostname)
    } catch {
      return false
    }
  })
  if (rest.length === 0 && allSocial) return true
  const shortLinks = links.every((l) => l.text.split(/\s+/).length <= 4)
  return links.length >= 4 && shortLinks && rest.length < 10
}

export function stripBoilerplate(md: string): string {
  let blocks = md.split(/\n{2,}/)
  const total = blocks.reduce((n, b) => n + b.length, 0)

  // 1) cut the footer: first footer marker in the back 40% of the text
  let offset = 0
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i]!
    if (offset >= total * 0.6 && i > 0 && FOOTER_START.some((re) => re.test(stripLinks(b)))) {
      blocks = blocks.slice(0, i)
      break
    }
    offset += b.length
  }

  // 2) drop boilerplate lines and link bars anywhere
  const kept: string[] = []
  let skipNext = false
  for (const block of blocks) {
    // "SPONSORED" / "Together with X" label: drop it and the ad block that follows
    if (skipNext) {
      skipNext = false
      if (!/^#/.test(block)) continue
    }
    if (SPONSOR_LABEL.test(stripLinks(block).trim())) {
      skipNext = true
      continue
    }
    const lines = block.split('\n').filter((line) => {
      const plain = stripLinks(line).trim()
      if (!plain) return false
      if (plain.length < 220 && BOILERPLATE.some((re) => re.test(plain))) return false
      return !isLinkBar(line)
    })
    const b = lines.join('\n').trim()
    if (!b || isLinkBar(b)) continue
    // lone list markers / separators
    if (/^[-–—_*=·•|\s]+$/.test(stripLinks(b))) continue
    kept.push(b)
  }

  // 3) collapse repeated blocks (e.g. "Read more" repeated, duplicated headers)
  const out: string[] = []
  for (const b of kept) if (out[out.length - 1] !== b) out.push(b)
  return out.join('\n\n').trim()
}

// ---------------------------------------------------------------------------
// Links

const GENERIC_LINK_TEXT = /^(read more|more|here|click here|link|this|learn more|continue reading|read the full (story|article|post)|full story|read|source|→|»)$/i
const BORING_LINK_TEXT = /\b(subscribe|sign up|unsubscribe|view (in|online)|share|refer|sponsor us|advertise|manage)\b/i

/** Main links in reading order (deduped by URL), titled by their anchor text. */
export function extractLinks(md: string, max = 30): LinkRef[] {
  const seen = new Set<string>()
  const links: LinkRef[] = []
  for (const m of md.matchAll(LINK_RE)) {
    let title = m[1]!.trim()
    const url = m[2]!
    if (seen.has(url) || BORING_LINK_TEXT.test(title)) continue
    let host = ''
    try {
      host = new URL(url).hostname.replace(/^www\./, '')
    } catch {
      continue
    }
    if (SOCIAL_HOSTS.test(host) && title.split(/\s+/).length <= 2) continue
    if (!title || GENERIC_LINK_TEXT.test(title) || /^https?:/i.test(title)) title = host
    seen.add(url)
    links.push({ title: title.slice(0, 160), url })
    if (links.length >= max) break
  }
  return links
}

export function wordCount(md: string): number {
  return stripLinks(md).split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length
}

/** Plain text (links reduced to their text) for search indexing and AI input. */
export function plainText(md: string): string {
  return stripLinks(md)
}

/**
 * Text for the model: links become "text [n]" with a numbered list, so the model
 * can cite links by number and never has to (or get to) write URLs itself.
 */
export function textForModel(md: string, links: LinkRef[]): string {
  const index = new Map(links.map((l, i) => [l.url, i + 1]))
  return md.replace(LINK_RE, (_m, text: string, url: string) => {
    const n = index.get(url)
    return n ? `${text} [${n}]` : text
  })
}
