<script setup lang="ts">
// FTS5 snippet with matches wrapped in \u0002…\u0003 → text + <mark>, without v-html.
import { computed } from 'vue'
const props = defineProps<{ text: string }>()
const parts = computed(() =>
  props.text
    .replace(/\[([^\]]*)\]\(https?:[^)\s]+\)/g, '$1')
    .split(/(\u0002[^\u0003]*\u0003)/)
    .filter(Boolean)
    .map((p) => (p.startsWith('\u0002') ? { mark: true, t: p.slice(1, -1) } : { mark: false, t: p })),
)
</script>

<template>
  <span><template v-for="(p, i) in parts" :key="i"><mark v-if="p.mark">{{ p.t }}</mark><template v-else>{{ p.t }}</template></template></span>
</template>
