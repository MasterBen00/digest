import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS } from '../shared/types'
import { addDays, currentEdition, editionFor, localDay, nextDigestAt, zonedTime } from '../shared/time'
import { chunkText, parseModelJson, toIntro, toItemSummary, withRetry } from '../worker/lib/aiutil'
import { normaliseSettings, toFtsQuery, validateSettings } from '../worker/lib/settings'
import { mockSummariser } from '../worker/ai/summariser'

const links = [
  { title: 'One', url: 'https://one.example' },
  { title: 'Two', url: 'https://two.example' },
]

describe('model output', () => {
  it('parses JSON wrapped in fences, chatter and think tags; tolerates trailing commas', () => {
    expect(parseModelJson('Sure!\n```json\n{"a": "x}", "b": [1,2,],}\n```')).toEqual({ a: 'x}', b: [1, 2] })
    expect(parseModelJson('<think>{"no": 1}</think>{"yes": true}')).toEqual({ yes: true })
    expect(parseModelJson({ already: 'object' })).toEqual({ already: 'object' })
    expect(() => parseModelJson('no json here')).toThrow()
  })

  it('maps link numbers to real links only (never invented URLs)', () => {
    const s = toItemSummary({ tldr: ' Big  day ', bullets: ['- one', 'two'], tags: ['AI', 'ai', 'Markets'], links: [2, 7, '1', 'https://evil.example'] }, links, 'medium')
    expect(s).toEqual({ tldr: 'Big day', bullets: ['one', 'two'], tags: ['ai', 'markets'], links: [links[1], links[0]] })
    expect(() => toItemSummary({}, links, 'short')).toThrow()
  })

  it('keeps only top stories that point at real items', () => {
    const r = toIntro({ intro: 'Hi.', top_stories: [{ title: 'A', summary: 's', items: [1, 99] }, { title: 'B', items: [42] }] }, new Set([1, 2]))
    expect(r).toEqual({ intro: 'Hi.', topStories: [{ title: 'A', summary: 's', itemIds: [1] }] })
  })
})

describe('chunking', () => {
  it('splits on paragraphs, respects the size and caps the number of chunks', () => {
    const para = 'word '.repeat(50).trim() // 249 chars
    const text = Array.from({ length: 10 }, () => para).join('\n\n')
    const { chunks, truncated } = chunkText(text, 600, 3)
    expect(chunks).toHaveLength(3)
    expect(chunks.every((c) => c.length <= 600)).toBe(true)
    expect(truncated).toBe(true)
    expect(chunkText('short', 600).chunks).toEqual(['short'])
  })

  it('hard-splits a single huge paragraph', () => {
    expect(chunkText('x'.repeat(1500), 600, 10).chunks.map((c) => c.length)).toEqual([600, 600, 300])
  })
})

describe('retry', () => {
  it('retries transient failures, then gives up', async () => {
    let n = 0
    const ok = await withRetry(async () => (++n < 3 ? Promise.reject(new Error('busy')) : 'done'), 3, 1, async () => {})
    expect([ok, n]).toEqual(['done', 3])
    await expect(withRetry(async () => Promise.reject(new Error('down')), 2, 1, async () => {})).rejects.toThrow('down')
  })
})

describe('mock summariser', () => {
  it('is deterministic and uses only the given links', async () => {
    const input = {
      newsletter: 'Dev Weekly',
      subject: 'Spring news',
      text: '# Dev Weekly\n\nSpring Boot 4.2 ships with virtual threads for every developer today.\n\nVue 3.6 makes Vapor mode stable for faster updates in apps.',
      links,
    }
    const o = { length: 'medium' as const, language: 'en' as const, priorityTopics: [] }
    const a = await mockSummariser.summariseItem(input, o)
    expect(a).toEqual(await mockSummariser.summariseItem(input, o))
    expect(a.tags).toContain('software')
    expect(a.links).toEqual(links)
  })
})

describe('time', () => {
  it('converts Dhaka wall-clock time to UTC', () => {
    expect(new Date(zonedTime('2026-11-23', '07:00', 'Asia/Dhaka')).toISOString()).toBe('2026-11-23T01:00:00.000Z')
    expect(localDay(Date.parse('2026-11-22T19:30:00Z'), 'Asia/Dhaka')).toBe('2026-11-23')
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
  })

  it('handles DST zones', () => {
    // New York: EDT (-4) in July, EST (-5) in December
    expect(new Date(zonedTime('2026-07-01', '07:00', 'America/New_York')).toISOString()).toBe('2026-07-01T11:00:00.000Z')
    expect(new Date(zonedTime('2026-12-01', '07:00', 'America/New_York')).toISOString()).toBe('2026-12-01T12:00:00.000Z')
  })

  it('computes edition windows and the next run', () => {
    const e = editionFor('2026-11-23', '07:00', 'Asia/Dhaka')
    expect([e.windowStart, e.windowEnd].map((t) => new Date(t).toISOString())).toEqual(['2026-11-22T01:00:00.000Z', '2026-11-23T01:00:00.000Z'])
    const before = currentEdition(Date.parse('2026-11-23T00:30:00Z'), '07:00', 'Asia/Dhaka') // 06:30 Dhaka
    expect(before.due).toBe(false)
    expect(before.windowEnd).toBe(Date.parse('2026-11-23T00:30:00Z'))
    expect(currentEdition(Date.parse('2026-11-23T02:00:00Z'), '07:00', 'Asia/Dhaka').due).toBe(true)
    expect(new Date(nextDigestAt(Date.parse('2026-11-23T02:00:00Z'), '07:00', 'Asia/Dhaka')).toISOString()).toBe('2026-11-24T01:00:00.000Z')
  })
})

describe('settings & search', () => {
  it('normalises and validates settings', () => {
    expect(normaliseSettings(null)).toEqual(DEFAULT_SETTINGS)
    expect(normaliseSettings({ digestTime: '25:00', language: 'fr', priorityTopics: [' AI ', 'AI', 3] })).toMatchObject({ digestTime: '07:00', language: 'en', priorityTopics: ['AI'] })
    expect(validateSettings({ ...DEFAULT_SETTINGS, timezone: 'Mars/Olympus' })).toEqual({ error: 'Unknown time zone' })
    expect(validateSettings({ ...DEFAULT_SETTINGS, digestTime: '6:00' })).toHaveProperty('error')
    expect(validateSettings({ ...DEFAULT_SETTINGS, language: 'bn' })).toEqual({ value: { ...DEFAULT_SETTINGS, language: 'bn' } })
  })

  it('turns user input into a safe FTS5 query', () => {
    expect(toFtsQuery('spring boot')).toBe('"spring"* "boot"*')
    expect(toFtsQuery('"virtual threads" AND OR NEAR(')).toBe('"virtual threads" "AND"* "OR"* "NEAR"*')
    expect(toFtsQuery('vue-3.6 "')).toBe('"vue 3 6"')
    expect(toFtsQuery('ঢাকা মেট্রো')).toBe('"ঢাকা"* "মেট্রো"*')
    expect(toFtsQuery('  *** ')).toBeNull()
  })
})
