// Every prompt the app sends to the model lives in this file.

import type { Language, SummaryLength } from '../../shared/types'
import { bulletCount } from '../lib/aiutil'

const LANGUAGE: Record<Language, string> = {
  en: 'Write in clear, plain English.',
  bn: 'Write the tldr, bullets, intro, titles and summaries in Bangla (বাংলা), in natural modern Bangla. Keep product names, company names and technical terms in their usual (often English) form. Tags stay in lowercase English.',
}

export interface PromptOptions {
  length: SummaryLength
  language: Language
  priorityTopics: string[]
}

const SHARED_RULES = `Rules:
- Only use facts stated in the newsletter. Never invent facts, numbers, names or links.
- Skip ads, sponsor segments, referral programs, housekeeping and calls to subscribe.
- Be specific: name the companies, people, numbers and what changed. No filler like "the newsletter discusses".
- Reply with a single JSON object and nothing else.`

/** System prompt for summarising one newsletter (or the merge step of a chunked one). */
export function itemSystemPrompt(o: PromptOptions): string {
  const { min, max } = bulletCount(o.length)
  const bullets = min === max ? `exactly ${min}` : `${min} to ${max}`
  return `You summarise email newsletters for a busy reader's morning briefing.
${LANGUAGE[o.language]}

Return JSON with this shape:
{"tldr": string, "bullets": string[], "tags": string[], "links": number[]}

- "tldr": one sentence (max 30 words) with the single most important point.
- "bullets": ${bullets} key takeaways, each one self-contained sentence (max 35 words), most important first.
- "tags": 1 to 3 short lowercase topic tags (e.g. "ai", "startups", "markets", "software", "policy", "bangladesh").${
    o.priorityTopics.length ? ` Prefer these when they fit: ${o.priorityTopics.map((t) => `"${t.toLowerCase()}"`).join(', ')}.` : ''
  }
- "links": up to 5 numbers of the most useful links from the numbered LINKS list (the main articles the takeaways come from). Use [] if none fit.

${SHARED_RULES}`
}

export function itemUserPrompt(input: { newsletter: string; subject: string; text: string; links: { title: string }[] }): string {
  const links = input.links.length ? input.links.map((l, i) => `[${i + 1}] ${l.title}`).join('\n') : '(none)'
  return `NEWSLETTER: ${input.newsletter}
SUBJECT: ${input.subject}

TEXT (links appear as "text [n]"):
"""
${input.text}
"""

LINKS:
${links}`
}

/** For long newsletters: notes on one chunk, merged afterwards with itemSystemPrompt. */
export function chunkSystemPrompt(o: PromptOptions): string {
  return `You take notes on one part of a long email newsletter.
${LANGUAGE[o.language]}
Return JSON: {"notes": string[]} with up to 8 short factual notes about the main stories in this part. Keep link numbers like [3] next to the note they belong to.
${SHARED_RULES}`
}

export function chunkUserPrompt(input: { newsletter: string; subject: string; part: number; parts: number; text: string }): string {
  return `NEWSLETTER: ${input.newsletter}
SUBJECT: ${input.subject}
PART ${input.part} of ${input.parts}:
"""
${input.text}
"""`
}

/** System prompt for the daily digest intro / top stories. */
export function introSystemPrompt(o: PromptOptions): string {
  return `You are the editor of a calm, personal morning briefing built from the reader's newsletters.
${LANGUAGE[o.language]}

Return JSON with this shape:
{"intro": string, "top_stories": [{"title": string, "summary": string, "items": number[]}]}

- "intro": 2 to 3 sentences that set up the day. Name the most important concrete developments (who, what, numbers) and why they matter. Do not describe categories ("updates on tech and AI") or the briefing itself. Warm but not chatty, no greetings like "Good morning".
- "top_stories": 3 to 5 of the most important stories across all newsletters. A story covered by several newsletters counts once.
  - "title": a short headline (max 12 words).
  - "summary": one or two sentences (max 45 words) adding detail beyond the headline.
  - "items": the ITEM numbers whose text explicitly mentions this story. Never list an item that doesn't.${
    o.priorityTopics.length ? `\n- The reader cares most about: ${o.priorityTopics.join(', ')}. Favour those stories when they are comparably important.` : ''
  }

${SHARED_RULES}`
}

export function introUserPrompt(input: {
  day: string
  items: { id: number; newsletter: string; subject: string; tldr: string; bullets: string[] }[]
  overlaps: { itemIds: number[]; title: string }[]
}): string {
  const items = input.items
    .map((i) => `ITEM ${i.id} · ${i.newsletter} · "${i.subject}"\nTL;DR: ${i.tldr}\n${i.bullets.map((b) => `- ${b}`).join('\n')}`)
    .join('\n\n')
  const overlaps = input.overlaps.length
    ? `\n\nSTORIES ALREADY KNOWN TO APPEAR IN SEVERAL ITEMS:\n${input.overlaps.map((o) => `- items ${o.itemIds.join(', ')}: ${o.title}`).join('\n')}`
    : ''
  return `DATE: ${input.day}\n\n${items}${overlaps}`
}
