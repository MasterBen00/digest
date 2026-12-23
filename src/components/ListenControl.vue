<script setup lang="ts">
// "Listen" for a briefing, with the voices installed in the browser. Hidden where speech isn't supported.
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import type { Digest } from '../../shared/types'
import { createPlayer, digestLanguage, pickVoice, SPEEDS, speechStories, type PlayerState } from '../lib/speech'

const props = defineProps<{ digest: Digest }>()

const synth = 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window ? window.speechSynthesis : null
const voices = shallowRef<SpeechSynthesisVoice[]>([])
// Browsers load the voice list late, so wait a moment before saying that a voice is missing.
const waited = ref(false)
const speed = ref(1)
const state = ref<PlayerState>({ status: 'idle', story: 0, total: 0, title: '', failed: false })

const language = computed(() => digestLanguage(props.digest))
const voice = computed(() => pickVoice(voices.value, language.value))
const languageName = computed(() => (language.value === 'bn' ? 'Bangla' : 'English'))
const active = computed(() => state.value.status !== 'idle')

// Held here because Chrome can lose the events of an utterance that nothing refers to.
let utterance: SpeechSynthesisUtterance | null = null
const player = createPlayer(
  {
    speak(part, rate, { onstart, onend, onerror }) {
      utterance = new SpeechSynthesisUtterance(part.text)
      const chosen = pickVoice(voices.value, part.lang) ?? voice.value
      utterance.voice = chosen
      utterance.lang = chosen?.lang.replace('_', '-') ?? part.lang
      utterance.rate = rate
      utterance.onstart = onstart
      utterance.onend = onend
      utterance.onerror = onerror
      synth?.speak(utterance)
    },
    cancel: () => synth?.cancel(),
  },
  (s) => (state.value = s),
)

function toggle() {
  if (state.value.status === 'playing') player.pause()
  else if (state.value.status === 'paused') player.resume()
  else player.play(speechStories(props.digest))
}

const main = ref<HTMLButtonElement>()
function stop() {
  player.stop()
  main.value?.focus()
}

watch(speed, (v) => player.setRate(v))
// Another edition, or a rebuilt one. A quiet refresh of the same edition keeps playing.
watch(() => `${props.digest.day} ${props.digest.updatedAt}`, () => player.stop())

const readVoices = () => (voices.value = synth?.getVoices() ?? [])
let timer: ReturnType<typeof setTimeout> | undefined
onMounted(() => {
  readVoices()
  synth?.addEventListener?.('voiceschanged', readVoices)
  timer = setTimeout(() => {
    readVoices()
    waited.value = true
  }, 1500)
  window.addEventListener('pagehide', player.stop)
})
onBeforeUnmount(() => {
  clearTimeout(timer)
  synth?.removeEventListener?.('voiceschanged', readVoices)
  window.removeEventListener('pagehide', player.stop)
  player.stop()
})
</script>

<template>
  <div v-if="synth" class="mt-3" role="group" aria-label="Listen to this briefing">
    <div class="flex flex-wrap items-center gap-2">
      <button ref="main" type="button" class="btn btn-ghost btn-sm" :disabled="!voice" @click="toggle">
        <svg viewBox="0 0 24 24" class="size-3.5" fill="currentColor" aria-hidden="true">
          <path :d="state.status === 'playing' ? 'M6 5h4v14H6zM14 5h4v14h-4z' : 'M7 4.5v15l12-7.5z'" />
        </svg>
        {{ state.status === 'playing' ? 'Pause' : state.status === 'paused' ? 'Resume' : 'Listen' }}
      </button>
      <template v-if="active">
        <button type="button" class="btn btn-ghost btn-sm" :disabled="state.story + 1 >= state.total" @click="player.next">Next story</button>
        <button type="button" class="btn btn-ghost btn-sm" @click="stop">Stop</button>
        <label class="inline-flex items-center gap-2 text-sm text-muted">
          Speed
          <select v-model.number="speed" class="rounded-full border border-line bg-surface-2 px-3 py-1.5 text-sm text-fg">
            <option v-for="s in SPEEDS" :key="s" :value="s">{{ s }}×</option>
          </select>
        </label>
      </template>
    </div>
    <p v-if="active" class="mt-2 text-sm text-muted">{{ state.story + 1 }} of {{ state.total }}: {{ state.title }}</p>
    <p v-if="active && voice && !voice.localService" class="mt-1 text-xs text-faint">This is an online voice, so your browser sends the text to its voice service.</p>
    <p v-if="state.failed" class="mt-2 text-sm text-warn" role="alert">Your browser couldn't play this voice. Check that this tab isn't muted, or try another browser.</p>
    <p v-if="!voice && (waited || voices.length)" class="mt-2 text-sm text-muted">
      No {{ languageName }} voice is installed in this browser. Add one in your device's text-to-speech settings, then reload.
    </p>
  </div>
</template>
