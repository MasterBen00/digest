<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import type { Settings, SourceRow, SourceStatus } from '../../shared/types'
import { api } from '../lib/api'
import { timeAgo } from '../lib/format'

const sources = ref<SourceRow[] | null>(null)
const settings = ref<Settings | null>(null)
const error = ref('')
const filter = ref<'all' | SourceStatus>('all')

onMounted(async () => {
  try {
    const [s, st] = await Promise.all([api.sources(), api.settings()])
    sources.value = s.sources
    settings.value = st.settings
  } catch (e) {
    error.value = e instanceof Error ? e.message : 'Could not load sources'
  }
})

const shown = computed(() => (sources.value ?? []).filter((s) => filter.value === 'all' || s.status === filter.value))
const counts = computed(() => {
  const c = { all: 0, unknown: 0, allowed: 0, muted: 0 }
  for (const s of sources.value ?? []) {
    c.all++
    c[s.status]++
  }
  return c
})

async function setStatus(s: SourceRow, status: SourceStatus) {
  const prev = s.status
  s.status = status
  try {
    await api.setSourceStatus(s.id, status)
  } catch (e) {
    s.status = prev
    error.value = e instanceof Error ? e.message : 'Update failed'
  }
}
</script>

<template>
  <div class="mx-auto max-w-3xl">
    <header class="rise pt-4 pb-6 sm:pt-10">
      <p class="eyebrow">Sources</p>
      <h1 class="mt-3 font-display text-4xl font-semibold tracking-[-0.03em] sm:text-5xl">Who writes to <span class="text-gradient">you</span></h1>
      <p v-if="settings" class="mt-4 max-w-prose text-muted">
        <template v-if="settings.allowlistMode === 'open'">Everyone's mail is accepted; senders you haven't allowed are flagged as new. Muted senders are dropped.</template>
        <template v-else>Strict mode: only <span class="text-fg">allowed</span> senders get in. Everything else is dropped (and counted here so you can allow it).</template>
        <RouterLink to="/settings" class="link ml-1">Change</RouterLink>
      </p>
    </header>

    <div class="mb-4 flex flex-wrap gap-1">
      <button v-for="f in ['all', 'unknown', 'allowed', 'muted'] as const" :key="f" type="button" class="nav-link capitalize" :class="filter === f && 'router-link-active'" @click="filter = f">
        {{ f === 'unknown' ? 'New' : f }} <span class="font-mono text-xs text-faint">{{ counts[f] }}</span>
      </button>
    </div>

    <p v-if="error" class="card p-5 text-danger">{{ error }}</p>
    <p v-else-if="sources && !shown.length" class="card p-8 text-center text-muted">No senders here yet.</p>

    <ul v-if="shown.length" class="card divide-y divide-line overflow-hidden">
      <li v-for="s in shown" :key="s.id" class="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:p-5">
        <div class="min-w-0 flex-1">
          <div class="flex flex-wrap items-center gap-2">
            <span class="font-medium">{{ s.name }}</span>
            <span v-if="s.status === 'unknown'" class="chip !py-0.5 !text-warn">New</span>
            <span v-else-if="s.status === 'allowed'" class="chip !py-0.5 !text-ok">Allowed</span>
            <span v-else class="chip !py-0.5">Muted</span>
          </div>
          <p class="mt-1 truncate font-mono text-xs text-faint">{{ s.address }}</p>
          <p class="mt-1.5 text-sm text-muted">
            {{ s.receivedCount }} received<template v-if="s.droppedCount"> · {{ s.droppedCount }} dropped</template> · last {{ timeAgo(s.lastSeen) }}
          </p>
        </div>
        <div class="flex shrink-0 gap-2">
          <button v-if="s.status !== 'allowed'" type="button" class="btn btn-ghost btn-sm" @click="setStatus(s, 'allowed')">Allow</button>
          <button v-if="s.status !== 'muted'" type="button" class="btn btn-ghost btn-sm" @click="setStatus(s, 'muted')">Mute</button>
          <button v-if="s.status !== 'unknown'" type="button" class="btn btn-ghost btn-sm text-muted" title="Back to 'new'" @click="setStatus(s, 'unknown')">Reset</button>
        </div>
      </li>
    </ul>
  </div>
</template>
