import { describe, expect, it } from 'vitest'
import type { ItemSummary } from '../shared/types'
import { canonicalTopic, fallbackTopStories, findDuplicates, groupByTopic, orderedItems, sameStory, verifyStoryItems, type DigestItem } from '../worker/lib/digest'

const item = (id: number, newsletter: string, tags: string[], bullets: string[], receivedAt = id): DigestItem => ({
  id,
  newsletter,
  receivedAt,
  summary: { tldr: bullets[0] ?? '', bullets, tags, links: [] } satisfies ItemSummary,
})

describe('topics', () => {
  it('merges synonyms and capitalises sensibly', () => {
    expect(canonicalTopic('Machine Learning')).toBe('AI')
    expect(canonicalTopic('llm')).toBe('AI')
    expect(canonicalTopic('venture-capital')).toBe('Startups')
    expect(canonicalTopic('open source')).toBe('Open Source')
    expect(canonicalTopic('saas pricing')).toBe('SAAS Pricing')
  })

  it('groups by primary topic, priority topics first, Other last', () => {
    const items = [
      item(1, 'A', ['markets'], ['x']),
      item(2, 'B', ['software', 'ai'], ['y']),
      item(3, 'C', ['ai'], ['z']),
      { id: 4, newsletter: 'D', receivedAt: 4, summary: null },
      item(5, 'E', ['markets', 'economy'], ['w']),
      item(6, 'F', ['bangladesh'], ['v']),
    ]
    const topics = groupByTopic(items, ['AI', 'Bangladesh'])
    expect(topics.map((t) => [t.topic, t.priority, t.itemIds])).toEqual([
      ['AI', true, [2, 3]], // item 2 is tagged software first, but AI is a priority topic
      ['Bangladesh', true, [6]],
      ['Markets', false, [1, 5]],
      ['Other', false, [4]],
    ])
    expect(orderedItems(items, topics).map((i) => i.id)).toEqual([2, 3, 6, 1, 5, 4])
  })
})

describe('dedupe', () => {
  const a = item(1, 'Signal Daily', ['ai'], [
    'Nimbus AI raised $400 million in a Series C led by Northstar Ventures at a $6 billion valuation.',
    'Chip stocks rallied after Tessera raised its revenue forecast by 12%.',
  ])
  const b = item(2, 'Dev Weekly', ['software'], [
    'Spring Boot 4.2 enables virtual threads by default.',
    'AI agent startup Nimbus raised $400M in a Series C round led by Northstar Ventures.',
  ])
  const c = item(3, 'Java Bytes', ['software'], ['Spring Boot 4.2 turns on virtual threads by default for web apps.', 'Hibernate 8 drops the Criteria API.'])

  it('recognises the same story told differently', () => {
    expect(sameStory(a.summary!.bullets[0]!, b.summary!.bullets[1]!)).toBe(true)
    expect(sameStory(a.summary!.bullets[1]!, b.summary!.bullets[0]!)).toBe(false)
  })

  it('marks later repeats and clusters multi-newsletter stories', () => {
    const { duplicates, clusters } = findDuplicates([a, b, c])
    expect(duplicates).toEqual([
      { itemId: 2, bullet: 1, sameAs: { itemId: 1, bullet: 0 } },
      { itemId: 3, bullet: 0, sameAs: { itemId: 2, bullet: 0 } },
    ])
    expect(clusters.map((cl) => cl.itemIds)).toEqual([
      [1, 2],
      [2, 3],
    ])
  })

  it('never marks bullets inside the same newsletter as duplicates', () => {
    const same = item(9, 'X', [], ['Nimbus raised $400 million in a Series C.', 'Nimbus raised $400 million in its Series C round.'])
    expect(findDuplicates([same]).duplicates).toEqual([])
  })

  it('drops items a model wrongly cites for a top story', () => {
    const metro = item(3, 'Dhaka Dispatch', ['bangladesh'], ['Metro Line 5 opened, linking Gabtoli to Aftabnagar in 35 minutes.'])
    const stories = verifyStoryItems(
      [
        { title: 'Dhaka Metro Line 5 opens', summary: 'Gabtoli to Aftabnagar in 35 minutes.', itemIds: [1, 3] },
        { title: 'Nimbus raises $400M', summary: 'Series C led by Northstar.', itemIds: [1, 2] },
        { title: 'Something nobody wrote about', summary: 'Purely invented.', itemIds: [2] },
      ],
      [a, b, metro],
    )
    expect(stories.map((s) => [s.title, s.itemIds])).toEqual([
      ['Dhaka Metro Line 5 opens', [3]],
      ['Nimbus raises $400M', [1, 2]],
    ])
  })

  it('builds fallback top stories from clusters first', () => {
    const items = [a, b, c]
    const { clusters } = findDuplicates(items)
    const stories = fallbackTopStories(items, clusters, groupByTopic(items, []), 3)
    // both clusters already cover all three items, so no single-item stories are added
    expect(stories.map((s) => s.itemIds)).toEqual([
      [1, 2],
      [2, 3],
    ])
    expect(stories[0]!.title).toBe('Nimbus AI raised $400 million in a Series C led by Northstar Ventures at a $6 billion…')
  })
})
