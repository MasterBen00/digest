import { createApp } from 'vue'
import { createRouter, createWebHistory } from 'vue-router'
import './style.css'
import App from './App.vue'
import { api, setUnauthorizedHandler } from './lib/api'
import { applySettings, authConfigured, authed } from './lib/prefs'
import TodayPage from './pages/TodayPage.vue'

const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/demo', name: 'demo', component: () => import('./pages/DemoPage.vue'), meta: { public: true, title: 'Sample briefing' } },
    { path: '/', name: 'today', component: TodayPage, meta: { title: 'Today' } },
    { path: '/login', name: 'login', component: () => import('./pages/LoginPage.vue'), meta: { public: true, title: 'Sign in' } },
    { path: '/d/:day', name: 'digest', component: () => import('./pages/DigestPage.vue'), meta: { title: 'Digest' } },
    { path: '/archive', name: 'archive', component: () => import('./pages/ArchivePage.vue'), meta: { title: 'Archive' } },
    { path: '/search', name: 'search', component: () => import('./pages/SearchPage.vue'), meta: { title: 'Search' } },
    { path: '/n/:id', name: 'newsletter', component: () => import('./pages/NewsletterPage.vue'), meta: { title: 'Newsletter' } },
    { path: '/sources', name: 'sources', component: () => import('./pages/SourcesPage.vue'), meta: { title: 'Sources' } },
    { path: '/settings', name: 'settings', component: () => import('./pages/SettingsPage.vue'), meta: { title: 'Settings' } },
    { path: '/:pathMatch(.*)*', redirect: '/' },
  ],
  scrollBehavior: (to, _from, saved) => saved ?? (to.hash ? { el: to.hash, top: 80, behavior: 'smooth' } : { top: 0 }),
})

let settingsLoaded = false
router.beforeEach(async (to) => {
  if (to.name === 'demo') return
  if (authed.value === null) {
    try {
      const s = await api.session()
      authed.value = s.authenticated
      authConfigured.value = s.configured
    } catch {
      authed.value = false
    }
  }
  if (authed.value && !settingsLoaded) {
    settingsLoaded = true
    void api.settings().then((r) => applySettings(r.settings), () => (settingsLoaded = false))
  }
  if (!to.meta.public && !authed.value) return { name: 'login', query: to.fullPath !== '/' ? { next: to.fullPath } : {} }
  if (to.name === 'login' && authed.value) return { path: '/' }
})

router.afterEach((to) => {
  document.title = to.name === 'today' ? 'Digest' : `${String(to.meta.title ?? '')} · Digest`
})

setUnauthorizedHandler(() => {
  authed.value = false
  if (router.currentRoute.value.name !== 'login') void router.push({ name: 'login', query: { next: router.currentRoute.value.fullPath } })
})

createApp(App).use(router).mount('#app')
