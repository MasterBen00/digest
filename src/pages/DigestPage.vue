<script setup lang="ts">
import { ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import type { Digest } from '../../shared/types'
import DigestView from '../components/DigestView.vue'
import { api } from '../lib/api'
import { addDays } from '../../shared/time'
import { shortDay } from '../lib/format'

const route = useRoute()
const digest = ref<Digest | null>(null)
const error = ref('')
const regenerating = ref(false)

async function load(day: string) {
  digest.value = null
  error.value = ''
  try {
    digest.value = (await api.digest(day)).digest
  } catch (e) {
    error.value = e instanceof Error ? e.message : 'Not found'
  }
}

async function regenerate() {
  if (!digest.value) return
  regenerating.value = true
  try {
    digest.value = (await api.regenerate(digest.value.day)).digest
  } finally {
    regenerating.value = false
  }
}

watch(() => String(route.params.day), load, { immediate: true })
</script>

<template>
  <div class="reading">
    <nav class="flex items-center justify-between pt-2 text-sm">
      <RouterLink :to="`/d/${addDays(String(route.params.day), -1)}`" class="nav-link">← {{ shortDay(addDays(String(route.params.day), -1)) }}</RouterLink>
      <RouterLink to="/archive" class="nav-link">Archive</RouterLink>
      <RouterLink :to="`/d/${addDays(String(route.params.day), 1)}`" class="nav-link">{{ shortDay(addDays(String(route.params.day), 1)) }} →</RouterLink>
    </nav>
    <p v-if="error" class="card mt-10 p-8 text-center text-muted">{{ error }}.</p>
    <DigestView v-if="digest" :digest="digest" :regenerating="regenerating" @regenerate="regenerate" />
  </div>
</template>
