<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import type { TodayPayload } from '../../shared/types'
import DigestView from '../components/DigestView.vue'
import ItemCard from '../components/ItemCard.vue'
import NoticeBanner from '../components/NoticeBanner.vue'
import { api } from '../lib/api'
import { formatDateTime, formatDay, formatTime } from '../lib/format'
import { applySettings } from '../lib/prefs'
import { localDay } from '../../shared/time'

const data = ref<TodayPayload | null>(null)
const error = ref('')
const regenerating = ref(false)

async function load() {
  try {
    data.value = await api.today()
    applySettings(data.value.settings)
    error.value = ''
  } catch (e) {
    error.value = e instanceof Error ? e.message : 'Could not load today'
  }
}

async function regenerate() {
  regenerating.value = true
  try {
    await api.regenerate()
    await load()
  } catch (e) {
    error.value = e instanceof Error ? e.message : 'Regenerate failed'
  } finally {
    regenerating.value = false
  }
}

async function dismiss(id: number) {
  await api.dismissNotice(id)
  if (data.value) data.value.notices = data.value.notices.filter((n) => n.id !== id)
}

// While something is still being summarised, refresh quietly.
let timer: ReturnType<typeof setInterval> | undefined
onMounted(async () => {
  await load()
  timer = setInterval(() => {
    if (data.value && (data.value.pendingCount > 0 || data.value.fresh.some((f) => f.status === 'pending')) && !document.hidden) void load()
  }, 8000)
})
onUnmounted(() => clearInterval(timer))

const isToday = (day: string) => data.value && day === localDay(Date.now(), data.value.settings.timezone)
</script>

<template>
  <div class="reading">
    <p v-if="error" class="card mt-6 p-5 text-danger">{{ error }}</p>

    <div v-if="data?.notices.length" class="mt-4 space-y-4">
      <NoticeBanner v-for="n in data.notices" :key="n.id" :notice="n" @dismiss="dismiss" />
    </div>

    <template v-if="data">
      <DigestView
        v-if="data.digest"
        :digest="data.digest"
        :is-today="!!isToday(data.digest.day)"
        :regenerating="regenerating"
        @regenerate="regenerate"
      />

      <!-- No digest yet: first-run state -->
      <section v-else class="rise pt-6 sm:pt-12">
        <p class="eyebrow">Morning briefing · {{ formatDay(localDay(Date.now(), data.settings.timezone)) }}</p>
        <h1 class="mt-4 font-display text-[2.4rem] leading-[1.05] font-semibold tracking-[-0.03em] sm:text-6xl">
          Your first <span class="text-gradient">digest</span> is on its way
        </h1>
        <p class="mt-6 text-lg leading-relaxed text-muted">
          The next briefing is built at <span class="text-fg">{{ formatDateTime(data.nextDigestAt) }}</span> from everything that arrives at your
          digest address. You can also build one now from what's already here.
        </p>
        <div class="mt-6 flex flex-wrap gap-3">
          <button type="button" class="btn btn-primary" :disabled="regenerating" @click="regenerate">{{ regenerating ? 'Building…' : 'Build digest now' }}</button>
          <RouterLink to="/settings" class="btn btn-ghost">Settings</RouterLink>
        </div>
        <ol class="card mt-10 space-y-3 p-6 text-muted sm:p-8">
          <li><span class="font-mono text-xs text-accent">01</span>&nbsp; Enable Email Routing and route <span class="font-mono text-fg">digest@</span> to this Worker.</li>
          <li><span class="font-mono text-xs text-accent">02</span>&nbsp; Subscribe newsletters to it, or forward them from Gmail with a filter.</li>
          <li><span class="font-mono text-xs text-accent">03</span>&nbsp; Confirm Gmail's forwarding code. It shows up right here.</li>
        </ol>
      </section>

      <!-- Arrived after the briefing was built -->
      <section v-if="data.fresh.length" class="mt-14 sm:mt-20" aria-labelledby="fresh">
        <h2 id="fresh" class="mb-2 flex items-center gap-3">
          <span class="font-display text-2xl font-semibold tracking-tight">{{ data.digest ? 'Since the briefing' : 'Arrived so far' }}</span>
          <span class="h-px flex-1 bg-line" />
          <span class="font-mono text-xs text-faint">{{ data.fresh.length }}</span>
        </h2>
        <p class="mb-5 text-sm text-muted">These go into the next digest at {{ formatTime(data.nextDigestAt) }}.</p>
        <div class="space-y-5">
          <ItemCard v-for="item in data.fresh" :key="item.id" :item="item" />
        </div>
      </section>
    </template>

    <div v-else-if="!error" class="mt-16 space-y-4" aria-busy="true">
      <div class="h-6 w-48 animate-pulse rounded-full bg-surface-2" />
      <div class="h-14 w-3/4 animate-pulse rounded-3xl bg-surface-2" />
      <div class="h-40 animate-pulse rounded-[28px] bg-surface-2" />
    </div>
  </div>
</template>
