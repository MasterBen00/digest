// Deterministic parts of the daily digest: topic grouping and cross-newsletter dedupe.
// The model only writes the intro / top stories on top of this.

import type { DigestTopic, DuplicateMark, ItemSummary, TopStory } from '../../shared/types'

export interface DigestItem {
  id: number
  newsletter: string
  receivedAt: number
  summary: ItemSummary | null
}

// ---- Topics ----------------------------------------------------------------

const SYNONYMS: [RegExp, string][] = [
  [/^(ai|a\.i\.|artificial intelligence|machine learning|ml|llms?|genai|generative ai|deep learning)$/, 'AI'],
  [/^(tech|technology|big tech)$/, 'Technology'],
  [/^(startups?|venture capital|vc|venture|funding|fundraising)$/, 'Startups'],
  [/^(markets?|stocks?|stock market|investing|investment|finance|financial markets)$/, 'Markets'],
  [/^(economy|economics|macro|macroeconomics|inflation)$/, 'Economy'],
  [/^(programming|software|software engineering|coding|dev|development|engineering)$/, 'Software'],
  [/^(security|cybersecurity|infosec)$/, 'Security'],
  [/^(crypto|cryptocurrency|bitcoin|web3|blockchain)$/, 'Crypto'],
  [/^(politics|policy|government|regulation)$/, 'Policy'],
  [/^(product|product management|pm)$/, 'Product'],
  [/^(design|ux|ui)$/, 'Design'],
  [/^(science|research)$/, 'Science'],
  [/^(health|healthcare|medicine|wellness)$/, 'Health'],
  [/^(climate|energy|climate tech|cleantech)$/, 'Climate & Energy'],
  [/^(career|careers|jobs|work|leadership|management)$/, 'Work & Leadership'],
  [/^(bangladesh|dhaka|bd)$/, 'Bangladesh'],
]

const ACRONYMS = new Set(['ai', 'vc', 'ux', 'ui', 'ml', 'api', 'eu', 'us', 'uk', 'llm', 'saas', 'ios', 'gpu'])

/** Canonical display form of a tag: synonyms merged, sensible capitalisation. */
export function canonicalTopic(tag: string): string {
  const t = tag.trim().toLowerCase().replace(/^#/, '').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ')
  if (!t) return ''
  for (const [re, name] of SYNONYMS) if (re.test(t)) return name
  return t
    .split(' ')
    .map((w) => (ACRONYMS.has(w) ? w.toUpperCase() : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(' ')
}

export const OTHER_TOPIC = 'Other'

/**
 * Groups items under one primary topic each. Priority topics (from Settings) win
 * when an item carries them, and their groups come first, in the order given.
 */
export function groupByTopic(items: DigestItem[], priorityTopics: string[]): DigestTopic[] {
  const priority = priorityTopics.map(canonicalTopic).filter(Boolean)
  const groups = new Map<string, number[]>()
  for (const item of [...items].sort((a, b) => a.receivedAt - b.receivedAt)) {
    const tags = (item.summary?.tags ?? []).map(canonicalTopic).filter(Boolean)
    const topic = tags.find((t) => priority.includes(t)) ?? tags[0] ?? OTHER_TOPIC
    groups.set(topic, [...(groups.get(topic) ?? []), item.id])
  }
  const rank = (t: string) => (priority.includes(t) ? priority.indexOf(t) : Infinity)
  return [...groups.entries()]
    .map(([topic, itemIds]) => ({ topic, priority: priority.includes(topic), itemIds }))
    .sort(
      (a, b) =>
        rank(a.topic) - rank(b.topic) ||
        Number(a.topic === OTHER_TOPIC) - Number(b.topic === OTHER_TOPIC) ||
        b.itemIds.length - a.itemIds.length ||
        a.topic.localeCompare(b.topic),
    )
}

// ---- Dedupe ----------------------------------------------------------------

const STOP = new Set(
  'a an the and or but of to in on for with by at from as is are was were be been being it its this that these those has have had will would can could should may might not no new says said say over into about after before than more most also just its their they them he she his her we our you your i up out how why what who which when where while all any some per via vs amid'.split(
    ' ',
  ),
)

export function contentWords(s: string): Set<string> {
  const words = s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .match(/[\p{L}\p{N}$%.]+/gu)
  const out = new Set<string>()
  for (let w of words ?? []) {
    w = w.replace(/^\.+|\.+$/g, '')
    if (w.length < 2 || STOP.has(w)) continue
    if (w.length > 4 && w.endsWith('s') && !w.endsWith('ss')) w = w.slice(0, -1) // light stemming
    out.add(w)
  }
  return out
}

export function similarity(a: Set<string>, b: Set<string>): { shared: number; jaccard: number; overlap: number } {
  let shared = 0
  for (const w of a) if (b.has(w)) shared++
  const union = a.size + b.size - shared
  return { shared, jaccard: union ? shared / union : 0, overlap: Math.min(a.size, b.size) ? shared / Math.min(a.size, b.size) : 0 }
}

/** Two bullets tell the same story. */
export function sameStory(a: string, b: string): boolean {
  const s = similarity(contentWords(a), contentWords(b))
  return s.shared >= 3 && (s.jaccard >= 0.4 || s.overlap >= 0.7)
}

export interface StoryCluster {
  /** Items (in digest order) that cover this story. */
  itemIds: number[]
  /** The first (canonical) bullet of the story. */
  title: string
}

/**
 * Finds bullets repeated across newsletters. Later repeats are marked as duplicates of
 * the first occurrence (by digest order) and the stories are clustered for "Top stories".
 */
export function findDuplicates(items: DigestItem[]): { duplicates: DuplicateMark[]; clusters: StoryCluster[] } {
  const duplicates: DuplicateMark[] = []
  const seen: { itemId: number; bullet: number; words: Set<string>; text: string }[] = []
  const clusterOf = new Map<string, StoryCluster>() // key: "itemId:bullet" of the canonical bullet

  for (const item of items) {
    const bullets = item.summary?.bullets ?? []
    bullets.forEach((text, bullet) => {
      const words = contentWords(text)
      const match = seen.find((s) => {
        if (s.itemId === item.id) return false
        const sim = similarity(s.words, words)
        return sim.shared >= 3 && (sim.jaccard >= 0.4 || sim.overlap >= 0.7)
      })
      if (match) {
        duplicates.push({ itemId: item.id, bullet, sameAs: { itemId: match.itemId, bullet: match.bullet } })
        const key = `${match.itemId}:${match.bullet}`
        const c = clusterOf.get(key) ?? { itemIds: [match.itemId], title: match.text }
        if (!c.itemIds.includes(item.id)) c.itemIds.push(item.id)
        clusterOf.set(key, c)
      } else {
        seen.push({ itemId: item.id, bullet, words, text })
      }
    })
  }
  const clusters = [...clusterOf.values()].sort((a, b) => b.itemIds.length - a.itemIds.length)
  return { duplicates, clusters }
}

/** Items in the order the digest shows them (topic by topic). */
export function orderedItems(items: DigestItem[], topics: DigestTopic[]): DigestItem[] {
  const byId = new Map(items.map((i) => [i.id, i]))
  return topics.flatMap((t) => t.itemIds.map((id) => byId.get(id)!).filter(Boolean))
}

/**
 * Keeps only the items that really mention a top story (models sometimes over-cite).
 * An item counts when its summary shares ≥ 2 content words with the story (or the
 * best-matching item is kept, so a story never loses all its sources). Stories that
 * end up with no plausible source are dropped.
 */
export function verifyStoryItems(stories: TopStory[], items: DigestItem[]): TopStory[] {
  const words = new Map(items.map((i) => [i.id, contentWords(i.summary ? `${i.summary.tldr} ${i.summary.bullets.join(' ')}` : '')]))
  const out: TopStory[] = []
  for (const s of stories) {
    const story = contentWords(`${s.title} ${s.summary}`)
    const scored = s.itemIds.map((id) => ({ id, shared: similarity(story, words.get(id) ?? new Set()).shared }))
    const kept = scored.filter((x) => x.shared >= 2).map((x) => x.id)
    if (kept.length) out.push({ ...s, itemIds: kept })
    else {
      const best = scored.sort((a, b) => b.shared - a.shared)[0]
      if (best && best.shared >= 1) out.push({ ...s, itemIds: [best.id] })
    }
  }
  return out
}

/** Fallback "Top stories" when the model is unavailable: multi-source stories first, then priority topics. */
export function fallbackTopStories(items: DigestItem[], clusters: StoryCluster[], topics: DigestTopic[], max = 4): TopStory[] {
  const byId = new Map(items.map((i) => [i.id, i]))
  const stories: TopStory[] = clusters.slice(0, max).map((c) => ({
    title: firstClause(c.title),
    summary: c.title,
    itemIds: c.itemIds,
  }))
  const used = new Set(stories.flatMap((s) => s.itemIds))
  for (const t of topics) {
    for (const id of t.itemIds) {
      if (stories.length >= max) break
      const it = byId.get(id)
      if (!it?.summary || used.has(id)) continue
      stories.push({ title: it.summary.tldr ? firstClause(it.summary.tldr) : it.newsletter, summary: it.summary.tldr, itemIds: [id] })
      used.add(id)
    }
  }
  return stories
}

function firstClause(s: string): string {
  const c = s.split(/(?<=[.!?])\s|[:;—–]\s/)[0] ?? s
  return c.length > 90 ? `${c.slice(0, 88).replace(/\s+\S*$/, '')}…` : c.replace(/[.]$/, '')
}
