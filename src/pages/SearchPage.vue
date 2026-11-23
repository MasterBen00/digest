<script setup lang="ts">
import { ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import type { SearchHit } from '../../shared/types'
import Snippet from '../components/Snippet.vue'
import { api } from '../lib/api'
import { formatDay } from '../lib/format'

const route = useRoute()
const router = useRouter()
const q = ref(typeof route.query.q === 'string' ? route.query.q : '')
const hits = ref<SearchHit[] | null>(null)
const busy = ref(false)
let timer: ReturnType<typeof setTimeout> | undefined
let seq = 0

async function run(query: string) {
  const mine = ++seq
  if (!query.trim()) {
    hits.value = null
    return
  }
  busy.value = true
  try {
    const r = await api.search(query)
    if (mine === seq) hits.value = r.hits
  } finally {
    if (mine === seq) busy.value = false
  }
}

watch(q, (v) => {
  clearTimeout(timer)
  timer = setTimeout(() => {
    void router.replace({ query: v ? { q: v } : {} })
    void run(v)
  }, 250)
})
void run(q.value)
</script>

<template>
  <div class="reading">
    <header class="rise pt-4 pb-6 sm:pt-10">
      <p class="eyebrow">Search</p>
      <h1 class="mt-3 font-display text-4xl font-semibold tracking-[-0.03em] sm:text-5xl">Find that <span class="text-gradient">story</span></h1>
    </header>
    <div class="relative">
      <svg viewBox="0 0 24 24" class="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-faint" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
        <circle cx="11" cy="11" r="7" />
        <path d="m20 20-3.5-3.5" />
      </svg>
      <input v-model="q" type="search" class="field !rounded-full !py-4 !pl-11" placeholder='Search newsletters and digests, e.g. "virtual threads"' autofocus aria-label="Search" />
    </div>
    <p class="mt-3 px-1 text-xs text-faint">Words match as prefixes; put a phrase in quotes for an exact match.</p>

    <p v-if="busy && !hits" class="mt-8 text-muted">Searching…</p>
    <p v-else-if="hits && !hits.length" class="card mt-8 p-8 text-center text-muted">No matches for “{{ q }}”.</p>

    <ul v-if="hits?.length" class="mt-8 space-y-3">
      <li v-for="h in hits" :key="`${h.kind}-${h.id}`">
        <RouterLink :to="h.kind === 'digest' ? `/d/${h.day}` : `/n/${h.id}`" class="card group block p-5 transition-colors hover:border-line-strong">
          <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span class="eyebrow" :class="h.kind === 'digest' ? '!text-accent' : ''">{{ h.kind === 'digest' ? 'Digest' : h.subtitle }}</span>
            <span class="font-mono text-[0.6875rem] text-faint">{{ formatDay(h.day, { weekday: false, year: true }) }}</span>
          </div>
          <h2 class="mt-2 font-display text-lg leading-snug font-semibold group-hover:text-accent">{{ h.title }}</h2>
          <p class="mt-2 text-sm leading-relaxed text-muted"><Snippet :text="h.snippet" /></p>
        </RouterLink>
      </li>
    </ul>
  </div>
</template>
