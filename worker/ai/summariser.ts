// Summarisers: Workers AI (production) and a deterministic mock (tests, offline dev).
// Pick with the SUMMARISER var: "ai" (default) or "mock".

import type { ItemSummary, LinkRef, TopStory } from '../../shared/types'
import { chunkText, parseModelJson, toIntro, toItemSummary, withRetry } from '../lib/aiutil'
import type { StoryCluster } from '../lib/digest'
import {
  chunkSystemPrompt,
  chunkUserPrompt,
  introSystemPrompt,
  introUserPrompt,
  itemSystemPrompt,
  itemUserPrompt,
  type PromptOptions,
} from './prompts'

export interface ItemInput {
  newsletter: string
  subject: string
  /** Text with links as "text [n]" (see textForModel). */
  text: string
  links: LinkRef[]
}

export interface IntroInput {
  day: string
  items: { id: number; newsletter: string; subject: string; tldr: string; bullets: string[] }[]
  overlaps: StoryCluster[]
}

export interface Summariser {
  /** Stored with each summary/digest so you can tell what wrote it. */
  model: string
  summariseItem(input: ItemInput, o: PromptOptions): Promise<ItemSummary>
  writeIntro(input: IntroInput, o: PromptOptions): Promise<{ intro: string; topStories: TopStory[] }>
}

export function getSummariser(env: Pick<Env, 'AI' | 'AI_MODEL' | 'SUMMARISER'>): Summariser {
  if ((env.SUMMARISER ?? '').toLowerCase() === 'mock') return mockSummariser
  return workersAiSummariser(env.AI, env.AI_MODEL || '@cf/meta/llama-4-scout-17b-16e-instruct')
}

// ---------------------------------------------------------------------------
// Workers AI

const ITEM_SCHEMA = {
  type: 'object',
  properties: {
    tldr: { type: 'string' },
    bullets: { type: 'array', items: { type: 'string' } },
    tags: { type: 'array', items: { type: 'string' } },
    links: { type: 'array', items: { type: 'integer' } },
  },
  required: ['tldr', 'bullets', 'tags', 'links'],
}
const INTRO_SCHEMA = {
  type: 'object',
  properties: {
    intro: { type: 'string' },
    top_stories: {
      type: 'array',
      items: {
        type: 'object',
        properties: { title: { type: 'string' }, summary: { type: 'string' }, items: { type: 'array', items: { type: 'integer' } } },
        required: ['title', 'summary', 'items'],
      },
    },
  },
  required: ['intro', 'top_stories'],
}
const NOTES_SCHEMA = { type: 'object', properties: { notes: { type: 'array', items: { type: 'string' } } }, required: ['notes'] }

export function workersAiSummariser(ai: Ai, model: string): Summariser {
  /** One chat call → parsed JSON. Falls back to plain prompting if JSON mode is rejected. */
  async function chat(system: string, user: string, schema: object, maxTokens: number): Promise<Record<string, unknown>> {
    let useSchema = true
    return withRetry(async () => {
      const params: Record<string, unknown> = {
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
        max_tokens: maxTokens,
        temperature: 0.2,
      }
      if (useSchema) params.response_format = { type: 'json_schema', json_schema: schema }
      try {
        const out = (await ai.run(model as Parameters<Ai['run']>[0], params as never)) as { response?: unknown } | string
        const reply = typeof out === 'string' ? out : out?.response
        return parseModelJson(reply)
      } catch (e) {
        useSchema = false // next attempt: plain prompting (the prompt already asks for JSON)
        throw e
      }
    })
  }

  return {
    model,
    async summariseItem(input, o) {
      const { chunks, truncated } = chunkText(input.text)
      let text = chunks[0] ?? ''
      if (chunks.length > 1) {
        // Map: notes per chunk (sequential keeps us gentle on rate limits), then reduce below.
        const notes: string[] = []
        for (let i = 0; i < chunks.length; i++) {
          try {
            const r = await chat(
              chunkSystemPrompt(o),
              chunkUserPrompt({ newsletter: input.newsletter, subject: input.subject, part: i + 1, parts: chunks.length, text: chunks[i]! }),
              NOTES_SCHEMA,
              600,
            )
            for (const n of Array.isArray(r.notes) ? r.notes : []) if (typeof n === 'string' && n.trim()) notes.push(`- ${n.trim()}`)
          } catch (e) {
            // one failed chunk shouldn't sink the whole newsletter
            console.warn(`[ai] chunk ${i + 1}/${chunks.length} failed`, e)
          }
        }
        if (!notes.length) throw new Error('All chunks failed to summarise')
        text = `(Notes taken from a long newsletter${truncated ? ', the end was cut' : ''}.)\n${notes.join('\n')}`
      }
      const raw = await chat(itemSystemPrompt(o), itemUserPrompt({ ...input, text }), ITEM_SCHEMA, 900)
      return toItemSummary(raw, input.links, o.length)
    },
    async writeIntro(input, o) {
      const raw = await chat(introSystemPrompt(o), introUserPrompt(input), INTRO_SCHEMA, 1200)
      return toIntro(raw, new Set(input.items.map((i) => i.id)))
    },
  }
}

// ---------------------------------------------------------------------------
// Mock: deterministic, offline, good enough to exercise the whole app.

const TAG_RULES: [string, RegExp][] = [
  ['ai', /\b(ai|a\.i\.|openai|anthropic|claude|gpt|llms?|machine learning|model|chatbot|gemini|nvidia)\b/i],
  ['startups', /\b(startups?|funding|raised|seed|series [a-d]|valuation|founders?|vc)\b/i],
  ['markets', /\b(stocks?|nasdaq|s&p|dow|shares|investors?|earnings|fed|interest rates?|bonds?)\b/i],
  ['software', /\b(developers?|javascript|typescript|java|spring|vue|react|kotlin|open[- ]source|github|release|api)\b/i],
  ['policy', /\b(regulat\w*|government|senate|eu|law|policy|ban|ministry)\b/i],
  ['bangladesh', /\b(bangladesh|dhaka|chattogram|taka|bdt)\b/i],
  ['security', /\b(breach|vulnerabilit\w*|hack\w*|ransomware|cve)\b/i],
  ['climate', /\b(climate|solar|renewable|emissions|carbon|battery)\b/i],
]

const sentence = (p: string) => {
  const s = p.replace(/\[([^\]]+)\]\s?\[\d+\]|\[\d+\]/g, (_m, t?: string) => t ?? '').replace(/\s+/g, ' ').trim()
  const first = s.match(/^.{20,}?[.!?](?=\s|$)/)?.[0] ?? s
  return first.length > 220 ? `${first.slice(0, 217).trimEnd()}…` : first
}

export const mockSummariser: Summariser = {
  model: 'mock',
  async summariseItem(input, o) {
    if (/\bFORCE_AI_ERROR\b/.test(input.text)) throw new Error('Mock summariser: forced failure')
    const paras = input.text
      .split(/\n{2,}/)
      .filter((p) => !p.startsWith('#'))
      .map((p) => p.replace(/^-\s+|^>\s?/gm, '').trim())
      .filter((p) => p.split(/\s+/).length >= 6)
    const max = o.length === 'short' ? 3 : o.length === 'detailed' ? 6 : 4
    const bullets = paras.slice(1, 1 + max).map(sentence)
    const tags = TAG_RULES.filter(([, re]) => re.test(`${input.subject}\n${input.text}`))
      .map(([t]) => t)
      .slice(0, 3)
    return {
      tldr: sentence(paras[0] ?? input.subject),
      bullets: bullets.length ? bullets : [sentence(paras[0] ?? input.subject)],
      tags: tags.length ? tags : ['general'],
      links: input.links.slice(0, 3),
    }
  },
  async writeIntro(input) {
    const names = [...new Set(input.items.map((i) => i.newsletter))]
    const list = names.length > 2 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names.join(' and ')
    const intro =
      `${input.items.length} newsletter${input.items.length === 1 ? '' : 's'} from ${list}.` +
      (input.overlaps.length ? ` ${input.overlaps.length} stor${input.overlaps.length === 1 ? 'y was' : 'ies were'} covered by more than one of them.` : '')
    const topStories: TopStory[] = input.overlaps.slice(0, 3).map((c) => ({ title: sentence(c.title).replace(/[.]$/, ''), summary: c.title, itemIds: c.itemIds }))
    for (const i of input.items) {
      if (topStories.length >= 4) break
      if (topStories.some((s) => s.itemIds.includes(i.id))) continue
      topStories.push({ title: i.subject.slice(0, 120), summary: i.tldr, itemIds: [i.id] })
    }
    return { intro, topStories }
  },
}
