<script setup lang="ts">
import type { ForwardingNotice } from '../../shared/types'
import { formatDateTime } from '../lib/format'

defineProps<{ notice: ForwardingNotice }>()
defineEmits<{ dismiss: [id: number] }>()
</script>

<template>
  <section class="card card-glow rise p-5 sm:p-7" aria-live="polite">
    <div class="flex items-start justify-between gap-3">
      <div class="min-w-0">
        <p class="eyebrow !text-accent">Action needed · Gmail forwarding</p>
        <h2 class="mt-2 font-display text-xl font-semibold tracking-tight [overflow-wrap:anywhere] sm:text-2xl">Confirm forwarding from {{ notice.requester ?? 'your Gmail' }}</h2>
      </div>
      <button type="button" class="btn btn-ghost btn-sm shrink-0 !px-3" title="Hide this notice" @click="$emit('dismiss', notice.id)">Dismiss</button>
    </div>
    <p class="mt-3 max-w-prose text-muted">
      Gmail sent a confirmation to this address on {{ formatDateTime(notice.receivedAt) }}. Enter the code in Gmail
      (<span class="text-fg">Settings → Forwarding and POP/IMAP</span>) or open the confirmation link.
    </p>
    <div class="mt-5 flex flex-wrap items-center gap-3">
      <div v-if="notice.code" class="rounded-2xl border border-line-strong bg-surface-2 px-5 py-3">
        <span class="eyebrow block">Confirmation code</span>
        <span class="font-mono text-2xl font-semibold tracking-[0.18em] select-all">{{ notice.code }}</span>
      </div>
      <a v-if="notice.link" :href="notice.link" target="_blank" rel="noopener noreferrer" class="btn btn-primary">Open Google confirmation ↗</a>
    </div>
    <p class="mt-4 flex items-center gap-2 text-sm" :class="notice.verified ? 'text-ok' : 'text-warn'">
      <span class="size-1.5 rounded-full bg-current" />
      <template v-if="notice.verified">Signed by google.com (DKIM pass).</template>
      <template v-else>Couldn't verify this came from Google. Only confirm if you just set up forwarding yourself.</template>
    </p>
  </section>
</template>
