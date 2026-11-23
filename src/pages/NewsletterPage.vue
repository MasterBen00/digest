<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import type { NewsletterDetail } from '../../shared/types'
import RichText from '../components/RichText.vue'
import { api } from '../lib/api'
import { formatDateTime, hostOf, readingMinutes } from '../lib/format'
import { langFor } from '../lib/prefs'

const route = useRoute()
const router = useRouter()
const n = ref<NewsletterDetail | null>(null)
const error = ref('')
const view = ref<'clean' | 'original'>('clean')
const originalHtml = ref<string | null>(null)
const busy = ref(false)

async function load(id: number) {
  n.value = null
  error.value = ''
  view.value = 'clean'
  originalHtml.value = null
  try {
    n.value = (await api.newsletter(id)).newsletter
  } catch (e) {
    error.value = e instanceof Error ? e.message : 'Not found'
  }
}
watch(() => Number(route.params.id), load, { immediate: true })

async function showOriginal() {
  view.value = 'original'
  if (originalHtml.value === null && n.value) originalHtml.value = (await api.original(n.value.id)).html
}

/**
 * The original HTML runs in a sandboxed iframe: no scripts, no same-origin access, links open
 * in a new tab. The page's CSP also applies to srcdoc, so remote images (tracking pixels) are blocked.
 */
const srcdoc = computed(() =>
  originalHtml.value === null
    ? ''
    : `<!doctype html><meta charset="utf-8"><base target="_blank"><meta name="referrer" content="no-referrer"><style>body{margin:16px;font-family:system-ui,sans-serif;background:#fff;color:#111}img{max-width:100%;height:auto}</style>${originalHtml.value}`,
)

async function resummarise() {
  if (!n.value) return
  busy.value = true
  try {
    const r = await api.resummarise(n.value.id)
    n.value = { ...r.newsletter, hasOriginalHtml: n.value.hasOriginalHtml }
  } catch (e) {
    error.value = e instanceof Error ? e.message : 'Summary failed'
  } finally {
    busy.value = false
  }
}

async function remove() {
  if (!n.value || !confirm('Delete this newsletter? This cannot be undone.')) return
  await api.deleteNewsletter(n.value.id)
  await router.push('/')
}
</script>

<template>
  <div class="reading">
    <p v-if="error" class="card mt-8 p-8 text-center text-muted">{{ error }}</p>

    <article v-if="n" class="rise">
      <header class="pt-4 pb-8 sm:pt-10">
        <div class="flex flex-wrap items-center gap-x-3 gap-y-2">
          <RouterLink to="/sources" class="eyebrow !text-accent hover:underline">{{ n.newsletter }}</RouterLink>
          <span class="font-mono text-[0.6875rem] text-faint">{{ formatDateTime(n.receivedAt) }} · {{ readingMinutes(n.wordCount) }} min read</span>
        </div>
        <h1 class="mt-4 font-display text-3xl leading-tight font-semibold tracking-[-0.025em] text-balance sm:text-5xl">{{ n.subject }}</h1>
        <p class="mt-4 flex flex-wrap gap-2 text-sm text-muted">
          <span class="chip !normal-case !tracking-normal">{{ n.fromAddress }}</span>
          <span v-if="n.forwarded" class="chip">Forwarded{{ n.forwardedBy ? ` by ${n.forwardedBy}` : '' }}</span>
          <span v-if="n.unknownSender" class="chip !text-warn">New sender</span>
        </p>
      </header>

      <section v-if="n.summary" class="card card-glow p-5 sm:p-7" :lang="langFor(n.summary.tldr)">
        <p class="eyebrow">Summary</p>
        <p class="mt-3 text-lg leading-relaxed">{{ n.summary.tldr }}</p>
        <ul class="prose-digest mt-4">
          <li v-for="(b, i) in n.summary.bullets" :key="i">{{ b }}</li>
        </ul>
      </section>
      <section v-else class="card p-5 text-sm sm:p-7" :class="n.status === 'failed' ? 'text-danger' : 'text-muted'">
        {{ n.status === 'failed' ? `Summary failed${n.error ? `: ${n.error}` : ''}.` : 'Summary pending…' }}
      </section>

      <div class="mt-8 flex flex-wrap items-center gap-2">
        <div class="inline-flex rounded-full border border-line bg-surface-2 p-1" role="tablist">
          <button type="button" role="tab" class="nav-link !py-1.5" :class="view === 'clean' && 'router-link-active'" :aria-selected="view === 'clean'" @click="view = 'clean'">Clean text</button>
          <button v-if="n.hasOriginalHtml" type="button" role="tab" class="nav-link !py-1.5" :class="view === 'original' && 'router-link-active'" :aria-selected="view === 'original'" @click="showOriginal">Original</button>
        </div>
        <span class="flex-1" />
        <button type="button" class="btn btn-ghost btn-sm" :disabled="busy" @click="resummarise">{{ busy ? 'Summarising…' : 'Re-summarise' }}</button>
        <button type="button" class="btn btn-danger btn-sm" @click="remove">Delete</button>
      </div>

      <div v-if="view === 'clean'" class="mt-8">
        <RichText :text="n.text" />
        <section v-if="n.links.length" class="mt-12 border-t border-line pt-6">
          <h2 class="eyebrow">Links in this issue</h2>
          <ul class="mt-4 space-y-2.5">
            <li v-for="l in n.links" :key="l.url" class="flex items-baseline gap-2">
              <a :href="l.url" target="_blank" rel="noopener noreferrer nofollow" class="link">{{ l.title }}</a>
              <span class="truncate font-mono text-[0.6875rem] text-faint">{{ hostOf(l.url) }}</span>
            </li>
          </ul>
        </section>
      </div>
      <div v-else class="mt-8">
        <p class="mb-3 text-xs text-faint">Shown in a sandbox with scripts off. Remote images are blocked so tracking pixels can't fire.</p>
        <iframe
          v-if="srcdoc"
          :srcdoc="srcdoc"
          sandbox="allow-popups allow-popups-to-escape-sandbox"
          referrerpolicy="no-referrer"
          title="Original email"
          class="h-[75dvh] w-full rounded-3xl border border-line bg-white"
        />
      </div>
    </article>
  </div>
</template>
