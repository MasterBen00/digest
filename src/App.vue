<script setup lang="ts">
import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import LogoMark from './components/LogoMark.vue'
import ThemeToggle from './components/ThemeToggle.vue'
import { api } from './lib/api'
import { authed } from './lib/prefs'

const route = useRoute()
const router = useRouter()
const showNav = computed(() => authed.value && !route.meta.public)

const nav = [
  { to: '/', label: 'Today' },
  { to: '/archive', label: 'Archive' },
  { to: '/search', label: 'Search' },
  { to: '/sources', label: 'Sources' },
  { to: '/settings', label: 'Settings' },
]

async function logout() {
  await api.logout().catch(() => {})
  authed.value = false
  await router.push('/login')
}
</script>

<template>
  <div class="mx-auto flex min-h-dvh w-full max-w-5xl flex-col px-4 sm:px-6">
    <header class="sticky top-0 z-20 -mx-4 flex items-center justify-between gap-3 border-b border-transparent bg-ink/70 px-4 py-3.5 backdrop-blur-xl sm:static sm:mx-0 sm:bg-transparent sm:px-0 sm:py-6 sm:backdrop-blur-none">
      <RouterLink to="/" class="group flex items-center gap-3">
        <LogoMark class="size-9 shrink-0 transition-transform group-hover:-rotate-6" />
        <span class="leading-tight">
          <span class="block font-display text-lg font-semibold tracking-tight">Digest</span>
          <span class="block font-mono text-[0.6875rem] tracking-[0.14em] text-faint uppercase">Morning briefing</span>
        </span>
      </RouterLink>
      <nav v-if="showNav" class="hidden items-center gap-1 md:flex" aria-label="Main">
        <RouterLink v-for="n in nav" :key="n.to" :to="n.to" class="nav-link" :class="n.to === '/' && route.name === 'digest' && 'router-link-active'">{{ n.label }}</RouterLink>
      </nav>
      <div class="flex items-center gap-2">
        <ThemeToggle />
        <button v-if="showNav" type="button" class="btn btn-ghost btn-sm hidden sm:inline-flex" @click="logout">Sign out</button>
      </div>
    </header>

    <!-- phone nav: a scrollable pill row under the header -->
    <nav v-if="showNav" class="-mx-4 flex gap-1 overflow-x-auto px-4 pb-2 [scrollbar-width:none] md:hidden" aria-label="Main">
      <RouterLink v-for="n in nav" :key="n.to" :to="n.to" class="nav-link" exact-active-class="router-link-active">{{ n.label }}</RouterLink>
    </nav>

    <main class="flex-1 pt-2 pb-20">
      <RouterView />
    </main>

    <footer class="flex flex-col items-center justify-between gap-2 border-t border-line py-6 text-sm text-muted sm:flex-row">
      <span>
        Made by
        <a href="https://baniamin.com" class="font-medium text-fg underline-offset-4 hover:underline">Baniamin Shams</a>
      </span>
      <span class="flex items-center gap-4">
        <button v-if="showNav" type="button" class="font-mono text-[0.6875rem] tracking-[0.14em] text-faint uppercase hover:text-muted sm:hidden" @click="logout">Sign out</button>
        <span class="font-mono text-[0.6875rem] tracking-[0.14em] text-faint uppercase">{{ route.name === 'demo' ? 'Fictional newsletters' : 'Private · not indexed' }}</span>
      </span>
    </footer>
  </div>
</template>
