<script setup lang="ts">
import { onMounted, ref } from 'vue'
import type { EmailDeliveryStatus, ForwardingNotice, Settings } from '../../shared/types'
import { api } from '../lib/api'
import { formatDateTime, formatDay } from '../lib/format'
import { applySettings } from '../lib/prefs'

const s = ref<Settings | null>(null)
const model = ref('')
const raw = ref(false)
const notificationsConfigured = ref(false)
const latestDelivery = ref<EmailDeliveryStatus | null>(null)
const topics = ref('')
const saving = ref(false)
const message = ref<{ ok: boolean; text: string } | null>(null)
const notices = ref<ForwardingNotice[]>([])

onMounted(async () => {
  const [r, n] = await Promise.all([api.settings(), api.notices(true)])
  s.value = r.settings
  model.value = r.model
  raw.value = r.raw
  notificationsConfigured.value = r.notificationsConfigured
  latestDelivery.value = r.latestEmailDelivery
  topics.value = r.settings.priorityTopics.join(', ')
  notices.value = n.notices
})

async function save() {
  if (!s.value) return
  saving.value = true
  message.value = null
  try {
    const next = { ...s.value, priorityTopics: topics.value.split(',').map((t) => t.trim()).filter(Boolean) }
    s.value = (await api.saveSettings(next)).settings
    topics.value = s.value.priorityTopics.join(', ')
    applySettings(s.value)
    message.value = { ok: true, text: 'Saved. New summaries and the next digest use these settings.' }
  } catch (e) {
    message.value = { ok: false, text: e instanceof Error ? e.message : 'Save failed' }
  } finally {
    saving.value = false
  }
}

const lengths = [
  { value: 'short', label: 'Short', hint: '3 bullets' },
  { value: 'medium', label: 'Medium', hint: '3–5 bullets' },
  { value: 'detailed', label: 'Detailed', hint: '5–6 bullets' },
] as const
</script>

<template>
  <div class="mx-auto max-w-2xl">
    <header class="rise pt-4 pb-6 sm:pt-10">
      <p class="eyebrow">Settings</p>
      <h1 class="mt-3 font-display text-4xl font-semibold tracking-[-0.03em] sm:text-5xl">Make it <span class="text-gradient">yours</span></h1>
    </header>

    <form v-if="s" class="space-y-5" @submit.prevent="save">
      <section class="card space-y-5 p-5 sm:p-7">
        <h2 class="eyebrow">Daily digest</h2>
        <div class="grid gap-4 sm:grid-cols-2">
          <label class="block">
            <span class="text-sm font-medium">Build time</span>
            <input v-model="s.digestTime" type="time" step="900" class="field mt-2" required />
            <span class="mt-1.5 block text-xs text-faint">Checked every 15 minutes by the cron.</span>
          </label>
          <label class="block">
            <span class="text-sm font-medium">Time zone</span>
            <input v-model="s.timezone" type="text" class="field mt-2" placeholder="Asia/Dhaka" required />
            <span class="mt-1.5 block text-xs text-faint">IANA name, e.g. Asia/Dhaka.</span>
          </label>
        </div>
        <label class="flex items-start gap-3">
          <input v-model="s.dailyNotification" type="checkbox" class="mt-1 size-4 accent-current" :disabled="!notificationsConfigured && !s.dailyNotification" />
          <span>
            <span class="block text-sm font-medium">Email me when the daily digest is ready</span>
            <span class="mt-1 block text-xs text-faint">{{ notificationsConfigured ? 'Sends a link to the email address configured for this instance.' : 'Daily email delivery needs to be configured on this instance.' }}</span>
          </span>
        </label>
        <div v-if="notificationsConfigured" class="rounded-2xl border border-line bg-surface-2 p-3 text-sm">
          <p class="font-medium">Latest daily email</p>
          <template v-if="latestDelivery">
            <RouterLink :to="'/d/' + latestDelivery.day" class="link">{{ formatDay(latestDelivery.day) }}</RouterLink>
            <p v-if="latestDelivery.state === 'accepted' && latestDelivery.acceptedAt !== null" class="text-muted">
              Accepted by the email provider at {{ formatDateTime(latestDelivery.acceptedAt) }}.
            </p>
            <p v-else-if="latestDelivery.state === 'expired'" class="text-danger">
              The email provider did not accept this edition before retries ended.
            </p>
            <p v-else class="text-muted">
              {{ latestDelivery.attempts }} {{ latestDelivery.attempts === 1 ? 'attempt' : 'attempts' }} so far.
              <template v-if="!s.dailyNotification">Daily email is turned off.</template>
              <template v-else-if="latestDelivery.retryAt !== null">Next retry scheduled for {{ formatDateTime(latestDelivery.retryAt) }}.</template>
              <template v-else>There are no more retries scheduled.</template>
            </p>
          </template>
          <p v-else class="text-muted">No daily email has been attempted yet.</p>
        </div>
        <label class="block">
          <span class="text-sm font-medium">Topics to prioritise</span>
          <input v-model="topics" type="text" class="field mt-2" placeholder="AI, Bangladesh, Software" />
          <span class="mt-1.5 block text-xs text-faint">Comma-separated. These topics come first and win when a newsletter covers several.</span>
        </label>
      </section>

      <section class="card space-y-5 p-5 sm:p-7">
        <h2 class="eyebrow">Summaries</h2>
        <fieldset>
          <legend class="text-sm font-medium">Length</legend>
          <div class="mt-2 grid grid-cols-3 gap-2">
            <label v-for="l in lengths" :key="l.value" class="cursor-pointer rounded-2xl border p-3 text-center transition-colors" :class="s.summaryLength === l.value ? 'border-signal bg-signal/10' : 'border-line bg-surface-2 hover:border-line-strong'">
              <input v-model="s.summaryLength" type="radio" name="length" :value="l.value" class="sr-only" />
              <span class="block font-medium">{{ l.label }}</span>
              <span class="block text-xs text-faint">{{ l.hint }}</span>
            </label>
          </div>
        </fieldset>
        <fieldset>
          <legend class="text-sm font-medium">Language</legend>
          <div class="mt-2 grid grid-cols-2 gap-2">
            <label v-for="l in [{ v: 'en', t: 'English' }, { v: 'bn', t: 'বাংলা (Bangla)' }] as const" :key="l.v" class="cursor-pointer rounded-2xl border p-3 text-center transition-colors" :class="[s.language === l.v ? 'border-signal bg-signal/10' : 'border-line bg-surface-2 hover:border-line-strong', l.v === 'bn' && 'bangla']">
              <input v-model="s.language" type="radio" name="language" :value="l.v" class="sr-only" />
              {{ l.t }}
            </label>
          </div>
          <span class="mt-1.5 block text-xs text-faint">Applies to new summaries and digests. Regenerate a digest to rewrite it.</span>
        </fieldset>
        <p class="text-xs text-faint">Model: <span class="font-mono">{{ model }}</span></p>
      </section>

      <section class="card space-y-4 p-5 sm:p-7">
        <h2 class="eyebrow">Senders</h2>
        <div class="flex items-start justify-between gap-4">
          <div>
            <p class="font-medium">Only accept allowed senders</p>
            <p class="mt-1 text-sm text-muted">Off: accept everyone and flag new senders. On: drop mail from anyone not allowed under Sources.</p>
          </div>
          <button
            type="button"
            role="switch"
            class="toggle mt-1"
            :aria-checked="s.allowlistMode === 'strict'"
            aria-label="Only accept allowed senders"
            @click="s.allowlistMode = s.allowlistMode === 'strict' ? 'open' : 'strict'"
          />
        </div>
      </section>

      <section class="card space-y-4 p-5 sm:p-7">
        <h2 class="eyebrow">Retention</h2>
        <div class="grid gap-4 sm:grid-cols-2">
          <label class="block">
            <span class="text-sm font-medium">Keep newsletters (days)</span>
            <input v-model.number="s.retentionNewsletterDays" type="number" min="1" max="3650" class="field mt-2" required />
          </label>
          <label class="block">
            <span class="text-sm font-medium">Keep digests (days)</span>
            <input v-model.number="s.retentionDigestDays" type="number" min="1" max="3650" class="field mt-2" required />
          </label>
        </div>
        <p class="text-xs text-faint">Cleanup runs once a day. Raw .eml archive in R2: {{ raw ? 'on' : 'off' }}.</p>
      </section>

      <div class="sticky bottom-4 z-10 flex items-center gap-3">
        <button type="submit" class="btn btn-primary" :disabled="saving">{{ saving ? 'Saving…' : 'Save settings' }}</button>
        <p v-if="message" class="rounded-full bg-surface/90 px-3 py-1.5 text-sm backdrop-blur" :class="message.ok ? 'text-ok' : 'text-danger'" role="status">{{ message.text }}</p>
      </div>
    </form>

    <section v-if="notices.length" class="card mt-10 p-5 sm:p-7">
      <h2 class="eyebrow">Gmail forwarding confirmations</h2>
      <ul class="mt-4 divide-y divide-line">
        <li v-for="n in notices" :key="n.id" class="flex flex-wrap items-center gap-3 py-3 text-sm">
          <span class="font-mono text-faint">{{ formatDateTime(n.receivedAt) }}</span>
          <span class="flex-1">{{ n.requester ?? 'Gmail' }}</span>
          <span v-if="n.code" class="font-mono tracking-[0.14em] select-all">{{ n.code }}</span>
          <a v-if="n.link" :href="n.link" target="_blank" rel="noopener noreferrer" class="link">Confirm ↗</a>
        </li>
      </ul>
    </section>
  </div>
</template>
