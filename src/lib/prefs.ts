import { computed, ref } from 'vue'
import type { Settings } from '../../shared/types'
import { displayTz } from './format'

export const authed = ref<boolean | null>(null)
export const authConfigured = ref(true)

const language = ref<Settings['language']>('en')
/** `lang` attribute for AI-written content (summaries, intro). */
export const contentLang = computed(() => (language.value === 'bn' ? 'bn' : undefined))

let banglaLoaded = false
function loadBangla() {
  if (banglaLoaded) return
  banglaLoaded = true
  void import('@fontsource-variable/noto-sans-bengali')
}

/** `lang` for a piece of AI-written text: Bangla when it contains Bengali script (font loaded on demand). */
export function langFor(text: string | null | undefined): string | undefined {
  if (text && /[ঀ-৿]/.test(text)) {
    loadBangla()
    return 'bn'
  }
  return contentLang.value
}

/** Remembers the settings that affect rendering; loads the Bangla font only when needed. */
export function applySettings(s: Pick<Settings, 'language' | 'timezone'>) {
  language.value = s.language
  displayTz.value = s.timezone
  if (s.language === 'bn') loadBangla()
}
