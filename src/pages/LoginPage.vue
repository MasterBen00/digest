<script setup lang="ts">
import { ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import LogoMark from '../components/LogoMark.vue'
import { api } from '../lib/api'
import { authConfigured, authed } from '../lib/prefs'

const route = useRoute()
const router = useRouter()
const password = ref('')
const error = ref('')
const busy = ref(false)

async function submit() {
  if (!password.value || busy.value) return
  busy.value = true
  error.value = ''
  try {
    await api.login(password.value)
    authed.value = true
    const next = typeof route.query.next === 'string' && route.query.next.startsWith('/') && !route.query.next.startsWith('//') ? route.query.next : '/'
    await router.replace(next)
  } catch (e) {
    error.value = e instanceof Error ? e.message : 'Sign-in failed'
    password.value = ''
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div class="grid min-h-[70dvh] place-items-center">
    <form class="card card-glow rise w-full max-w-sm p-7 sm:p-9" @submit.prevent="submit">
      <LogoMark class="size-12" />
      <h1 class="mt-6 font-display text-3xl font-semibold tracking-tight">Welcome back</h1>
      <p class="mt-2 text-muted">Your newsletters, distilled into one calm morning read.</p>
      <p v-if="!authConfigured" class="mt-5 rounded-2xl bg-warn/10 px-4 py-3 text-sm text-warn">
        Sign-in isn't configured. Set the <code class="font-mono">APP_PASSWORD</code> and <code class="font-mono">SESSION_SECRET</code> secrets.
      </p>
      <label class="mt-7 block">
        <span class="eyebrow">Password</span>
        <input v-model="password" type="password" autocomplete="current-password" class="field mt-2" autofocus required />
      </label>
      <p v-if="error" class="mt-3 text-sm text-danger" role="alert">{{ error }}</p>
      <button type="submit" class="btn btn-primary mt-6 w-full" :disabled="busy || !password">{{ busy ? 'Signing in…' : 'Sign in' }}</button>
      <RouterLink class="btn btn-ghost mt-3 w-full" to="/demo">Read a sample briefing</RouterLink>
    </form>
  </div>
</template>
