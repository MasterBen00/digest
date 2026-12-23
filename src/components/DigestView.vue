<script setup lang="ts">
import { computed } from 'vue'
import type { Digest } from '../../shared/types'
import { formatDay, formatTime, readingMinutes } from '../lib/format'
import ItemCard from './ItemCard.vue'
import ListenControl from './ListenControl.vue'
import { langFor } from '../lib/prefs'

const props = defineProps<{ digest: Digest; excerpts?: Record<number, string>; regenerating?: boolean; isToday?: boolean }>()
defineEmits<{ regenerate: [] }>()

const byId = computed(() => new Map(props.digest.items.map((i) => [i.id, i])))

/** item id → (bullet → item that covered it first) */
const repeats = computed(() => {
  const m = new Map<number, Map<number, { id: number; newsletter: string }>>()
  for (const d of props.digest.content.duplicates) {
    const first = byId.value.get(d.sameAs.itemId)
    if (!first) continue
    const inner = m.get(d.itemId) ?? new Map<number, { id: number; newsletter: string }>()
    inner.set(d.bullet, { id: first.id, newsletter: first.newsletter })
    m.set(d.itemId, inner)
  }
  return m
})

const words = computed(() =>
  props.digest.items.reduce((n, i) => n + (i.summary ? `${i.summary.tldr} ${i.summary.bullets.join(' ')}`.split(/\s+/).length : 0), 0) +
  props.digest.content.intro.split(/\s+/).length,
)
const newsletterCount = computed(() => new Set(props.digest.items.map((i) => i.newsletter)).size)
const failed = computed(() => props.digest.items.filter((i) => !i.summary).length)

function downloadBriefing() {
  const { day, content } = props.digest
  const stories = content.topStories.map(({ title, summary, itemIds }) => {
    const sources = [...new Set(itemIds.map(id => byId.value.get(id)?.newsletter).filter(Boolean))]
    return [title, summary, sources.length ? `Sources: ${sources.join(', ')}` : ''].filter(Boolean).join('\n')
  })
  const body = [`Briefing · ${day}`, props.excerpts ? 'Sample briefing · Fictional sources' : '', content.intro, ...stories]
    .filter(Boolean).join('\n\n')
  const url = URL.createObjectURL(new Blob([body + '\n'], { type: 'text/plain;charset=utf-8' }))
  const download = document.createElement('a')
  download.href = url
  download.download = `digest-${day}.txt`
  download.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
</script>

<template>
  <div>
    <!-- Masthead -->
    <header class="rise pt-4 pb-8 sm:pt-10 sm:pb-12">
      <p class="eyebrow">{{ isToday ? 'Morning briefing' : 'Briefing' }} · {{ formatDay(digest.day, { year: !isToday }) }}</p>
      <h1 class="mt-4 font-display text-[2.4rem] leading-[1.05] font-semibold tracking-[-0.03em] text-balance sm:text-6xl">
        <template v-if="isToday">Today's <span class="text-gradient">digest</span></template>
        <template v-else>{{ formatDay(digest.day, { weekday: true }) }}</template>
      </h1>
      <p class="mt-6 text-lg leading-relaxed text-fg/85 sm:text-xl sm:leading-relaxed" :lang="langFor(digest.content.intro)">{{ digest.content.intro }}</p>
      <div class="mt-6 flex flex-wrap items-center gap-2">
        <span class="chip">{{ digest.itemCount }} item{{ digest.itemCount === 1 ? '' : 's' }} · {{ newsletterCount }} source{{ newsletterCount === 1 ? '' : 's' }}</span>
        <span class="chip">{{ readingMinutes(words) }} min read</span>
        <span class="chip" :title="`Covers ${formatTime(digest.content.windowStart)} → ${formatTime(digest.content.windowEnd)}`">Updated {{ formatTime(digest.updatedAt) }}</span>
        <button v-if="digest.content.topStories.length" type="button" class="btn btn-ghost btn-sm" @click="downloadBriefing">Download top stories</button>
        <button v-if="!excerpts" type="button" class="btn btn-ghost btn-sm ml-auto" :disabled="regenerating" @click="$emit('regenerate')">
          <svg viewBox="0 0 24 24" class="size-3.5" :class="regenerating && 'animate-spin'" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M21 12a9 9 0 1 1-2.64-6.36M21 4v5h-5" />
          </svg>
          {{ regenerating ? 'Regenerating…' : 'Regenerate' }}
        </button>
      </div>
      <ListenControl v-if="digest.items.length" :digest="digest" />
      <p v-if="digest.error" class="mt-4 text-sm text-warn">{{ digest.error }}<template v-if="failed"> They're listed under Other; open them to read the full text.</template></p>
    </header>

    <!-- Top stories -->
    <section v-if="digest.content.topStories.length" class="card card-glow rise p-5 sm:p-8" aria-labelledby="top-stories">
      <h2 id="top-stories" class="eyebrow">Top stories</h2>
      <ol class="mt-5 space-y-6">
        <li v-for="(s, i) in digest.content.topStories" :key="i" class="grid grid-cols-[2.25rem_1fr] gap-x-2 sm:grid-cols-[3rem_1fr]">
          <span class="font-mono text-sm leading-7 font-semibold text-gradient">{{ String(i + 1).padStart(2, '0') }}</span>
          <div :lang="langFor(s.title + s.summary)">
            <h3 class="font-display text-lg leading-snug font-semibold tracking-tight text-balance sm:text-xl">{{ s.title }}</h3>
            <p v-if="s.summary && !s.summary.startsWith(s.title.replace(/…$/, ''))" class="mt-1.5 leading-relaxed text-muted">{{ s.summary }}</p>
            <p class="mt-2 flex flex-wrap gap-1.5">
              <a v-for="id in s.itemIds" :key="id" :href="`#item-${id}`" class="chip !normal-case !tracking-normal hover:!text-fg">
                {{ byId.get(id)?.newsletter ?? 'Newsletter' }}
              </a>
            </p>
          </div>
        </li>
      </ol>
    </section>

    <!-- By topic -->
    <section v-for="t in digest.content.topics" :key="t.topic" class="mt-12 sm:mt-16" :aria-label="t.topic">
      <h2 class="mb-5 flex items-center gap-3">
        <span class="font-display text-2xl font-semibold tracking-tight">{{ t.topic }}</span>
        <span v-if="t.priority" class="chip !py-0.5 !text-accent">Priority</span>
        <span class="h-px flex-1 bg-line" />
        <span class="font-mono text-xs text-faint">{{ t.itemIds.length }}</span>
      </h2>
      <div class="space-y-5">
        <template v-for="id in t.itemIds" :key="id">
          <ItemCard v-if="byId.get(id)" :item="byId.get(id)!" :repeats="repeats.get(id)" :excerpt="excerpts?.[id]" />
        </template>
      </div>
    </section>

    <p v-if="!digest.items.length" class="card mt-8 p-8 text-center text-muted">No newsletters arrived in this edition's window.</p>
  </div>
</template>
