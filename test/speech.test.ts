import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Digest, NewsletterCard } from '../shared/types'
import { createPlayer, digestLanguage, MAX_UTTERANCE, pickVoice, speechStories, splitUtterances, type PlayerState, type SpeechHandlers } from '../src/lib/speech'

describe('splitUtterances', () => {
  it('keeps short text whole and drops links', () => {
    expect(splitUtterances('  Hello\n there. ')).toEqual(['Hello there.'])
    expect(splitUtterances('Read https://example.com/a?b=1 today')).toEqual(['Read today'])
    expect(splitUtterances(' ')).toEqual([])
  })
  it('prefers sentence ends, then commas, then spaces, and loses no words', () => {
    const sentence = 'The reading room opens on Saturday at the old ferry landing by the river. '
    expect(splitUtterances(sentence.repeat(4))[0]).toBe(sentence.repeat(2).trim())
    expect(splitUtterances('word '.repeat(20) + 'end, ' + 'word '.repeat(40))[0]).toMatch(/end,$/)
    const bangla = 'নদীর ধারে বই পড়ার ঘর খুলছে। '.repeat(20)
    for (const text of [sentence.repeat(9), bangla, 'word '.repeat(200)]) {
      const parts = splitUtterances(text)
      expect(Math.max(...parts.map((p) => p.length))).toBeLessThanOrEqual(MAX_UTTERANCE)
      expect(parts.join(' ')).toBe(text.trim())
    }
    expect(splitUtterances(bangla)[0]).toMatch(/।$/)
  })
  it('cuts an endless word without splitting a character', () => {
    for (const unit of ['কি', '😀', 'x']) {
      const parts = splitUtterances('a' + unit.repeat(300))
      expect(parts.join('')).toBe('a' + unit.repeat(300))
      for (const p of parts.slice(1)) expect(p.startsWith(unit)).toBe(true)
      expect(Math.max(...parts.map((p) => p.length))).toBeLessThanOrEqual(MAX_UTTERANCE)
    }
  })
})

const card = (id: number, over: Partial<NewsletterCard> = {}): NewsletterCard => ({
  id, receivedAt: 0, subject: `Subject ${id}`, newsletter: `Letter ${id}`, fromAddress: '', forwarded: false, unknownSender: false,
  status: 'summarised', wordCount: 1, error: null, summary: { tldr: `Short ${id}.`, bullets: ['One.', 'Two.'], tags: [], links: [] }, ...over,
})
const digest: Pick<Digest, 'content' | 'items'> = {
  content: {
    intro: 'Good morning.',
    topStories: [{ title: 'Big news', summary: 'It happened.', itemIds: [1] }, { title: 'Same…', summary: 'Same words again.', itemIds: [1] }],
    topics: [{ topic: 'AI', priority: false, itemIds: [2, 1, 3, 9] }],
    duplicates: [{ itemId: 2, bullet: 1, sameAs: { itemId: 1, bullet: 0 } }],
    windowStart: 0, windowEnd: 0,
  },
  items: [card(1), card(2), card(3, { summary: null })],
}

describe('speechStories', () => {
  it('follows the page and skips repeats and items without a summary', () => {
    expect(speechStories(digest).map((s) => [s.title, s.parts.map((p) => p.text)])).toEqual([
      ['Introduction', ['Good morning.']],
      ['Big news', ['Big news', 'It happened.']],
      ['Same…', ['Same words again.']],
      ['Subject 2', ['Letter 2', 'Subject 2', 'Short 2.', 'One.']],
      ['Subject 1', ['Letter 1', 'Subject 1', 'Short 1.', 'One.', 'Two.']],
    ])
  })
  it('detects a Bangla digest and tags each part with its language', () => {
    const bn = { ...digest, content: { ...digest.content, intro: 'শুভ সকাল।' } }
    expect([digestLanguage(digest), digestLanguage(bn)]).toEqual(['en', 'bn'])
    expect(speechStories(bn).slice(0, 2).flatMap((s) => s.parts.map((p) => p.lang))).toEqual(['bn', 'en', 'en'])
  })
})

describe('pickVoice', () => {
  const v = (name: string, lang: string, localService = true, def = false) => ({ name, lang, localService, default: def })
  it('matches the language, on-device first', () => {
    const voices = [v('Online', 'en-US', false, true), v('AU', 'en-AU'), v('UK', 'en_GB'), v('German', 'de-DE', true, true)]
    expect(pickVoice(voices, 'en')?.name).toBe('UK')
    expect(pickVoice(voices.slice(0, 1), 'en')?.name).toBe('Online')
    expect(pickVoice([v('India', 'bn_IN'), v('Bangladesh', 'bn-BD')], 'bn')?.name).toBe('Bangladesh')
  })
  it('is null when nothing fits', () => {
    expect(pickVoice([v('German', 'de-DE'), v('Benga', 'bnx')], 'bn')).toBeNull()
    expect(pickVoice([], 'en')).toBeNull()
  })
})

describe('createPlayer', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())
  const stories = [
    { title: 'A', parts: [{ text: 'a1', lang: 'en' as const }, { text: 'a2', lang: 'en' as const }] },
    { title: 'B', parts: [{ text: 'b1', lang: 'en' as const }] },
  ]
  function setup() {
    const spoken: { text: string; rate: number; h: SpeechHandlers }[] = []
    let state = {} as PlayerState
    const engine = { speak: vi.fn((p: { text: string }, rate: number, h: SpeechHandlers) => void spoken.push({ text: p.text, rate, h })), cancel: vi.fn() }
    const player = createPlayer(engine, (s) => (state = s))
    return { player, engine, spoken, texts: () => spoken.map((s) => s.text), state: () => state, end: () => spoken.at(-1)!.h.onend() }
  }

  it('speaks one piece at a time to the end', () => {
    const s = setup()
    s.player.play(stories)
    s.spoken[0]!.h.onstart()
    expect(s.texts()).toEqual(['a1'])
    s.end()
    s.end()
    expect(s.state()).toMatchObject({ status: 'playing', story: 1, total: 2, title: 'B' })
    s.end()
    expect(s.texts()).toEqual(['a1', 'a2', 'b1'])
    expect(s.state()).toMatchObject({ status: 'idle', failed: false })
  })

  it('pause keeps the place, and late events of the cancelled piece are ignored', () => {
    const s = setup()
    s.player.play(stories)
    s.end()
    s.player.pause()
    expect(s.engine.cancel).toHaveBeenCalledTimes(1)
    s.spoken.at(-1)!.h.onend()
    s.spoken.at(-1)!.h.onerror()
    expect(s.state()).toMatchObject({ status: 'paused', story: 0, failed: false })
    s.player.resume()
    expect(s.texts()).toEqual(['a1', 'a2', 'a2'])
  })

  it('next moves on, while paused too, and stops at the last story', () => {
    const s = setup()
    s.player.play(stories)
    s.player.next()
    vi.runAllTimers()
    expect(s.texts()).toEqual(['a1', 'b1'])
    s.player.next()
    expect(s.state()).toMatchObject({ status: 'playing', story: 1 })
    s.player.stop()
    s.player.play(stories)
    s.player.pause()
    s.player.next()
    vi.runAllTimers()
    expect(s.texts()).toEqual(['a1', 'b1', 'a1'])
    s.player.resume()
    expect(s.texts().at(-1)).toBe('b1')
  })

  it('a new speed repeats the current piece at that speed', () => {
    const s = setup()
    s.player.setRate(1.25)
    s.player.play(stories)
    s.player.setRate(2)
    vi.runAllTimers()
    expect(s.spoken.map((x) => [x.text, x.rate])).toEqual([['a1', 1.25], ['a1', 2]])
  })

  it('stop cancels everything, including a queued restart', () => {
    const s = setup()
    s.player.play(stories)
    s.player.next()
    s.player.stop()
    vi.runAllTimers()
    expect(s.texts()).toEqual(['a1'])
    expect(s.state().status).toBe('idle')
    const cancels = s.engine.cancel.mock.calls.length
    s.player.stop()
    expect(s.engine.cancel).toHaveBeenCalledTimes(cancels)
  })

  it('reports a browser that ends everything without speaking', () => {
    const s = setup()
    s.player.play(stories)
    for (let i = 0; i < 3; i++) s.end()
    expect(s.state()).toMatchObject({ status: 'idle', failed: true })
  })

  it('reports a voice that fails', () => {
    const s = setup()
    s.player.play(stories)
    s.spoken[0]!.h.onerror()
    expect(s.state()).toMatchObject({ status: 'idle', failed: true })
  })
})
