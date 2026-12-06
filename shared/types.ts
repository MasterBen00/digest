// Types shared by the Worker API and the Vue client.

export type SummaryLength = 'short' | 'medium' | 'detailed'
export type Language = 'en' | 'bn'
export type AllowlistMode = 'open' | 'strict'
export type SourceStatus = 'unknown' | 'allowed' | 'muted'
export type ItemStatus = 'pending' | 'summarised' | 'failed'

export interface Settings {
  /** "HH:MM", 24h, in `timezone`. */
  digestTime: string
  timezone: string
  priorityTopics: string[]
  summaryLength: SummaryLength
  language: Language
  /** open = accept everyone (flag unknown senders); strict = only allowed senders. */
  allowlistMode: AllowlistMode
  dailyNotification: boolean
  retentionNewsletterDays: number
  retentionDigestDays: number
}

export const DEFAULT_SETTINGS: Settings = {
  digestTime: '07:00',
  timezone: 'Asia/Dhaka',
  priorityTopics: [],
  summaryLength: 'medium',
  language: 'en',
  allowlistMode: 'open',
  dailyNotification: false,
  retentionNewsletterDays: 90,
  retentionDigestDays: 365,
}

export interface EmailDeliveryStatus {
  day: string
  state: 'accepted' | 'pending' | 'expired'
  attempts: number
  acceptedAt: number | null
  retryAt: number | null
}

export interface LinkRef {
  title: string
  url: string
}

export interface ItemSummary {
  tldr: string
  bullets: string[]
  tags: string[]
  links: LinkRef[]
}

/** A newsletter as listed in digests, search and the archive (no full text). */
export interface NewsletterCard {
  id: number
  receivedAt: number
  subject: string
  newsletter: string
  fromAddress: string
  forwarded: boolean
  unknownSender: boolean
  status: ItemStatus
  wordCount: number
  summary: ItemSummary | null
  error: string | null
}

export interface NewsletterDetail extends NewsletterCard {
  text: string
  hasOriginalHtml: boolean
  forwardedBy: string | null
  listId: string | null
  links: LinkRef[]
}

export interface TopStory {
  title: string
  summary: string
  itemIds: number[]
}

export interface DigestTopic {
  topic: string
  priority: boolean
  itemIds: number[]
}

/** Bullets that repeat a story already covered by an earlier item in the digest. */
export interface DuplicateMark {
  itemId: number
  bullet: number
  sameAs: { itemId: number; bullet: number }
}

export interface DigestContent {
  intro: string
  topStories: TopStory[]
  topics: DigestTopic[]
  duplicates: DuplicateMark[]
  windowStart: number
  windowEnd: number
}

export interface Digest {
  id: number
  day: string
  createdAt: number
  updatedAt: number
  itemCount: number
  model: string
  error: string | null
  content: DigestContent
  items: NewsletterCard[]
}

export interface DigestListEntry {
  day: string
  itemCount: number
  intro: string
}

export interface SourceRow {
  id: number
  address: string
  name: string
  listId: string | null
  status: SourceStatus
  firstSeen: number
  lastSeen: number
  receivedCount: number
  droppedCount: number
}

export interface ForwardingNotice {
  id: number
  receivedAt: number
  code: string | null
  link: string | null
  requester: string | null
  subject: string
  verified: boolean
  dismissed: boolean
}

export interface SearchHit {
  kind: 'newsletter' | 'digest'
  id: number
  day: string
  title: string
  subtitle: string
  receivedAt: number
  /** Snippet text where matches are wrapped in \u0002 … \u0003 (rendered as <mark> by the client). */
  snippet: string
}

export interface TodayPayload {
  digest: Digest | null
  /** Items received after the digest window closed (they'll be in the next edition). */
  fresh: NewsletterCard[]
  pendingCount: number
  notices: ForwardingNotice[]
  nextDigestAt: number
  settings: Settings
}
