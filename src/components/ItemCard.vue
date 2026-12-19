<script setup lang="ts">
import { computed } from 'vue'
import type { NewsletterCard } from '../../shared/types'
import { formatDateTime, hostOf, readingMinutes } from '../lib/format'
import { langFor } from '../lib/prefs'

const props = defineProps<{
  item: NewsletterCard
  excerpt?: string
  /** bullet index → item that already covered it */
  repeats?: Map<number, { id: number; newsletter: string }>
}>()

const lang = computed(() => langFor(props.item.summary?.tldr))

const bullets = computed(() =>
  (props.item.summary?.bullets ?? []).map((text, i) => ({ text, repeatOf: props.repeats?.get(i) ?? null })),
)
const visible = computed(() => bullets.value.filter((b) => !b.repeatOf))
const repeated = computed(() => bullets.value.filter((b) => b.repeatOf))
</script>

<template>
  <article :id="`item-${item.id}`" tabindex="-1" class="card scroll-mt-24 p-5 target:ring-2 target:ring-accent sm:p-7">
    <header class="flex flex-wrap items-center gap-x-3 gap-y-1.5">
      <span class="eyebrow !text-accent">{{ item.newsletter }}</span>
      <span class="font-mono text-[0.6875rem] tracking-[0.08em] text-faint">{{ formatDateTime(item.receivedAt) }}</span>
      <span class="font-mono text-[0.6875rem] tracking-[0.08em] text-faint">· {{ readingMinutes(item.wordCount) }} min</span>
      <span v-if="item.forwarded" class="chip !py-0.5" title="Arrived via a forward; the original sender was detected">Forwarded</span>
      <span v-if="item.unknownSender" class="chip !py-0.5 !text-warn" title="Not on your allowed list yet. Review it under Sources.">New sender</span>
    </header>

    <h3 class="mt-3 font-display text-xl leading-snug font-semibold tracking-tight text-balance sm:text-[1.4rem]">
      <RouterLink v-if="!excerpt" :to="`/n/${item.id}`" class="hover:text-accent">{{ item.subject }}</RouterLink>
      <template v-else>{{ item.subject }}</template>
    </h3>

    <template v-if="item.summary">
      <p class="mt-3 text-[1.0625rem] leading-relaxed text-fg" :lang="lang">
        <span class="mr-1.5 font-mono text-[0.6875rem] font-semibold tracking-[0.14em] text-gradient uppercase">TL;DR</span>
        {{ item.summary.tldr }}
      </p>
      <ul v-if="visible.length" class="prose-digest mt-4 !text-[1rem] text-fg/90" :lang="lang">
        <li v-for="(b, i) in visible" :key="i">{{ b.text }}</li>
      </ul>
      <details v-if="repeated.length" class="mt-3 text-sm text-muted">
        <summary class="cursor-pointer font-medium">Also covered by other sources ({{ repeated.length }})</summary>
        <ul class="mt-2 space-y-2" :lang="lang">
          <li v-for="(b, i) in repeated" :key="i">
            {{ b.text }}
            <a v-if="b.repeatOf" :href="`#item-${b.repeatOf.id}`" class="text-accent underline underline-offset-2">
              See {{ b.repeatOf.newsletter }}
            </a>
          </li>
        </ul>
      </details>

      <div v-if="item.summary.links.length || item.summary.tags.length" class="mt-5 flex flex-wrap items-center gap-2">
        <a
          v-for="l in item.summary.links"
          :key="l.url"
          :href="l.url"
          target="_blank"
          rel="noopener noreferrer nofollow"
          class="group inline-flex max-w-full items-center gap-1.5 rounded-full border border-line bg-surface-2 px-3 py-1.5 text-sm transition-colors hover:border-line-strong"
          :title="l.url"
        >
          <span class="truncate">{{ l.title }}</span>
          <span class="shrink-0 font-mono text-[0.625rem] text-faint group-hover:text-muted">{{ hostOf(l.url) }} ↗</span>
        </a>
      </div>
    </template>

    <p v-else-if="item.status === 'failed'" class="mt-3 rounded-2xl bg-danger/10 px-4 py-3 text-sm text-danger">
      Couldn't summarise this one{{ item.error ? `: ${item.error}` : '' }}. The full text is still here.
    </p>
    <p v-else-if="item.error" class="mt-3 rounded-2xl bg-warn/10 px-4 py-3 text-sm text-warn">
      The last summary attempt failed ({{ item.error }}). It will be retried automatically; the full text is already here.
    </p>
    <p v-else class="mt-3 flex items-center gap-2 text-sm text-muted">
      <span class="pulse-dot size-2 rounded-full bg-signal text-signal" />
      Summarising…
    </p>

    <footer class="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
      <span class="flex flex-wrap gap-1.5">
        <span v-for="t in item.summary?.tags ?? []" :key="t" class="chip !py-0.5">{{ t }}</span>
      </span>
      <RouterLink v-if="!excerpt" :to="`/n/${item.id}`" class="text-sm font-medium text-accent hover:underline">Read full →</RouterLink>
    </footer>
    <details v-if="excerpt" class="mt-3 text-sm">
      <summary class="cursor-pointer font-medium text-accent">Read source excerpt</summary>
      <blockquote class="mt-3 border-l-2 border-line pl-4 leading-relaxed text-muted">{{ excerpt }}</blockquote>
    </details>
  </article>
</template>
