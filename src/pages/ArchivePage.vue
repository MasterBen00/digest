<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import type { NewsletterCard } from '../../shared/types'
import { api, type ArchiveDay } from '../lib/api'
import { formatDay, formatTime } from '../lib/format'

const days = ref<ArchiveDay[] | null>(null)
const error = ref('')
const open = ref<string | null>(null)
const items = ref<Record<string, NewsletterCard[]>>({})

onMounted(async () => {
  try {
    days.value = (await api.archive()).days
  } catch (e) {
    error.value = e instanceof Error ? e.message : 'Could not load the archive'
  }
})

/** Group days by month for a calm, scannable list. */
const months = computed(() => {
  const m = new Map<string, ArchiveDay[]>()
  for (const d of days.value ?? []) {
    const key = new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(Date.parse(`${d.day}T12:00:00Z`))
    m.set(key, [...(m.get(key) ?? []), d])
  }
  return [...m.entries()]
})

async function toggle(day: string) {
  open.value = open.value === day ? null : day
  if (open.value && !items.value[day]) items.value[day] = (await api.newsletters({ day })).newsletters
}
</script>

<template>
  <div class="reading">
    <header class="rise pt-4 pb-8 sm:pt-10">
      <p class="eyebrow">Archive</p>
      <h1 class="mt-3 font-display text-4xl font-semibold tracking-[-0.03em] sm:text-5xl">Every <span class="text-gradient">briefing</span></h1>
      <p class="mt-4 text-muted">Digests are kept for a year, newsletters for 90 days (change it in Settings).</p>
    </header>

    <p v-if="error" class="card p-5 text-danger">{{ error }}</p>
    <p v-else-if="days && !days.length" class="card p-8 text-center text-muted">Nothing here yet. Your first digest will show up after it's built.</p>

    <section v-for="[month, list] in months" :key="month" class="mb-10">
      <h2 class="eyebrow mb-3">{{ month }}</h2>
      <ul class="card divide-y divide-line overflow-hidden">
        <li v-for="d in list" :key="d.day">
          <div class="flex items-start gap-4 p-4 sm:p-5">
            <div class="w-12 shrink-0 text-center">
              <div class="font-display text-2xl leading-none font-semibold">{{ d.day.slice(8) }}</div>
              <div class="mt-1 font-mono text-[0.625rem] tracking-[0.14em] text-faint uppercase">
                {{ new Intl.DateTimeFormat('en-GB', { weekday: 'short', timeZone: 'UTC' }).format(Date.parse(`${d.day}T12:00:00Z`)) }}
              </div>
            </div>
            <div class="min-w-0 flex-1">
              <RouterLink v-if="d.digest" :to="`/d/${d.day}`" class="group block">
                <span class="font-medium group-hover:text-accent">{{ formatDay(d.day) }}</span>
                <span class="mt-1 line-clamp-2 block text-sm leading-relaxed text-muted">{{ d.digest.intro }}</span>
              </RouterLink>
              <span v-else class="font-medium text-muted">{{ formatDay(d.day) }} <span class="text-sm text-faint">· no digest</span></span>
              <button v-if="d.received" type="button" class="mt-2 font-mono text-[0.6875rem] tracking-[0.1em] text-faint uppercase hover:text-muted" :aria-expanded="open === d.day" @click="toggle(d.day)">
                {{ d.received }} received {{ open === d.day ? '▴' : '▾' }}
              </button>
              <ul v-if="open === d.day" class="mt-3 space-y-2">
                <li v-for="n in items[d.day] ?? []" :key="n.id">
                  <RouterLink :to="`/n/${n.id}`" class="group flex items-baseline gap-2 text-sm">
                    <span class="font-mono text-[0.6875rem] text-faint">{{ formatTime(n.receivedAt) }}</span>
                    <span class="truncate"><span class="text-muted">{{ n.newsletter }}</span> · <span class="group-hover:text-accent">{{ n.subject }}</span></span>
                  </RouterLink>
                </li>
              </ul>
            </div>
            <span v-if="d.digest" class="chip shrink-0 !py-0.5">{{ d.digest.itemCount }}</span>
          </div>
        </li>
      </ul>
    </section>
  </div>
</template>
