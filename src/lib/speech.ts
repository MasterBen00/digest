// Reads a briefing aloud with the browser's own speech synthesis. The logic takes the engine as a
// parameter, so it can be tested without a browser.
import type { Digest, Language } from '../../shared/types'

/** Chrome cuts off long utterances, so text is spoken in pieces of at most this many characters. */
export const MAX_UTTERANCE = 180
export const SPEEDS = [0.75, 1, 1.25, 1.5, 2]

export interface SpeechPart {
  text: string
  lang: Language
}
export interface SpeechStory {
  title: string
  parts: SpeechPart[]
}
export interface VoiceLike {
  name: string
  lang: string
  localService: boolean
  default: boolean
}

const langOf = (text: string): Language => (/[ঀ-৿]/.test(text) ? 'bn' : 'en')

/** Cuts at the last match of `at` that fits, or returns 0. */
function cutAt(text: string, at: RegExp): number {
  let cut = 0
  for (const m of text.slice(0, MAX_UTTERANCE + 1).matchAll(at)) {
    const end = m.index + m[0].trimEnd().length
    if (end <= MAX_UTTERANCE) cut = end
  }
  return cut
}

/** Splits text into short utterances, at sentence ends if possible, then commas, then spaces. */
export function splitUtterances(text: string): string[] {
  let rest = text.replace(/https?:\/\/\S+/g, ' ').replace(/\s+/g, ' ').trim()
  const out: string[] = []
  while (rest.length > MAX_UTTERANCE) {
    let cut = cutAt(rest, /[.!?।…]["'”’)]*\s/g) || cutAt(rest, /[,;:—–]\s/g) || cutAt(rest, /\s/g)
    if (!cut) {
      // One very long word: don't cut through a surrogate pair or before a combining sign.
      cut = MAX_UTTERANCE
      while (cut > 1 && /^[\p{M}\u200c\u200d\udc00-\udfff]/u.test(rest.slice(cut))) cut--
    }
    out.push(rest.slice(0, cut).trim())
    rest = rest.slice(cut).trim()
  }
  if (rest) out.push(rest)
  return out
}

const partsOf = (texts: string[]): SpeechPart[] => texts.flatMap((t) => splitUtterances(t).map((text) => ({ text, lang: langOf(t) })))

/** The briefing in page order: intro, top stories, then each newsletter by topic without repeated points. */
export function speechStories({ content, items }: Pick<Digest, 'content' | 'items'>): SpeechStory[] {
  const byId = new Map(items.map((i) => [i.id, i]))
  const repeated = new Set(content.duplicates.filter((d) => byId.has(d.sameAs.itemId)).map((d) => `${d.itemId}:${d.bullet}`))
  const stories: SpeechStory[] = [{ title: 'Introduction', parts: partsOf([content.intro]) }]
  for (const s of content.topStories) {
    const same = s.summary.startsWith(s.title.replace(/…$/, ''))
    stories.push({ title: s.title, parts: partsOf(same ? [s.summary || s.title] : [s.title, s.summary]) })
  }
  for (const id of content.topics.flatMap((t) => t.itemIds)) {
    const item = byId.get(id)
    if (!item?.summary) continue
    const bullets = item.summary.bullets.filter((_, i) => !repeated.has(`${id}:${i}`))
    stories.push({ title: item.subject, parts: partsOf([item.newsletter, item.subject, item.summary.tldr, ...bullets]) })
  }
  return stories.filter((s) => s.parts.length)
}

/** The language the summaries are written in; names and subjects can still be English in a Bangla digest. */
export function digestLanguage({ content, items }: Pick<Digest, 'content' | 'items'>): Language {
  return langOf([content.intro, ...content.topStories.map((s) => s.summary), ...items.map((i) => i.summary?.tldr ?? '')].join(' '))
}

/** Best installed voice for a language: on-device before online, then the usual region, then the browser's default. */
export function pickVoice<V extends VoiceLike>(voices: V[], lang: Language): V | null {
  const tag = (v: V) => v.lang.toLowerCase().replace('_', '-')
  const region = lang === 'bn' ? ['bn-bd'] : ['en-us', 'en-gb']
  const rank = (v: V) => (v.localService ? 4 : 0) + (region.includes(tag(v)) ? 2 : 0) + (v.default ? 1 : 0)
  return voices.filter((v) => tag(v).split('-')[0] === lang).sort((a, b) => rank(b) - rank(a))[0] ?? null
}

export interface SpeechHandlers {
  onstart: () => void
  onend: () => void
  onerror: () => void
}
export interface SpeechEngine {
  speak(part: SpeechPart, rate: number, handlers: SpeechHandlers): void
  cancel(): void
}
export interface PlayerState {
  status: 'idle' | 'playing' | 'paused'
  story: number
  total: number
  title: string
  failed: boolean
}

/** Some browsers drop an utterance queued in the same moment as a cancel. */
const AFTER_CANCEL_MS = 80

export function createPlayer(engine: SpeechEngine, onChange: (s: PlayerState) => void) {
  let stories: SpeechStory[] = []
  let status: PlayerState['status'] = 'idle'
  let story = 0
  let part = 0
  let rate = 1
  // Events from an utterance that was cancelled arrive late; they carry an old turn and are ignored.
  let turn = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  // A browser that can't speak (a muted tab, for example) may end every piece without starting it.
  let started = false

  const emit = (failed = false) => onChange({ status, story, total: stories.length, title: stories[story]?.title ?? '', failed })

  function speak() {
    const current = stories[story]?.parts[part]
    if (!current) return stop()
    const mine = ++turn
    engine.speak(current, rate, {
      onstart() {
        started = true
      },
      onend() {
        if (mine !== turn) return
        if (++part >= stories[story]!.parts.length) {
          part = 0
          story++
          if (story >= stories.length) return stop(!started)
          emit()
        }
        speak()
      },
      onerror() {
        if (mine === turn) stop(true)
      },
    })
  }

  function halt() {
    turn++
    clearTimeout(timer)
    engine.cancel()
  }
  function restart() {
    halt()
    timer = setTimeout(speak, AFTER_CANCEL_MS)
  }
  function stop(failed = false) {
    if (status === 'idle') return
    halt()
    status = 'idle'
    story = part = 0
    emit(failed)
  }

  return {
    play(list: SpeechStory[]) {
      if (status !== 'idle' || !list.length) return
      stories = list
      started = false
      status = 'playing'
      emit()
      speak() // directly in the click, which some browsers require
    },
    // The engine's own pause is unreliable (Android ends the speech, Chrome times out), so this
    // cancels and later repeats the current short piece.
    pause() {
      if (status !== 'playing') return
      halt()
      status = 'paused'
      emit()
    },
    resume() {
      if (status !== 'paused') return
      status = 'playing'
      emit()
      speak()
    },
    next() {
      if (status === 'idle' || story + 1 >= stories.length) return
      story++
      part = 0
      if (status === 'playing') restart()
      emit()
    },
    setRate(value: number) {
      rate = value
      if (status === 'playing') restart()
    },
    stop: () => stop(),
  }
}
