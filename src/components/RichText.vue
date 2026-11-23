<script setup lang="ts">
// Renders the cleaned newsletter text (our tiny Markdown subset) as Vue VNodes.
// No v-html: email content can never inject markup, and only http(s) links are clickable.
import { h, type VNode } from 'vue'

const props = defineProps<{ text: string }>()

const LINK = /\[([^\]]*)\]\((https?:[^)\s]+)\)/g

function inline(s: string): (VNode | string)[] {
  const out: (VNode | string)[] = []
  let last = 0
  for (const m of s.matchAll(LINK)) {
    if (m.index! > last) out.push(s.slice(last, m.index))
    let href = ''
    try {
      const u = new URL(m[2]!)
      if (u.protocol === 'https:' || u.protocol === 'http:') href = u.toString()
    } catch {
      /* not a URL */
    }
    out.push(href ? h('a', { href, class: 'link', target: '_blank', rel: 'noopener noreferrer nofollow' }, m[1]) : m[1]!)
    last = m.index! + m[0].length
  }
  if (last < s.length) out.push(s.slice(last))
  return out
}

function render(): VNode[] {
  const blocks = props.text.split(/\n{2,}/)
  const nodes: VNode[] = []
  for (const block of blocks) {
    const lines = block.split('\n')
    const heading = block.match(/^(#{1,3}) (.+)$/s)
    if (heading && lines.length === 1) {
      nodes.push(h(`h${Math.min(3, heading[1]!.length + 1)}`, inline(heading[2]!)))
    } else if (lines.every((l) => l.startsWith('- '))) {
      nodes.push(h('ul', lines.map((l) => h('li', inline(l.slice(2))))))
    } else if (lines.every((l) => l.startsWith('>'))) {
      nodes.push(h('blockquote', inline(lines.map((l) => l.replace(/^>\s?/, '')).join(' '))))
    } else {
      const children: (VNode | string)[] = []
      lines.forEach((l, i) => {
        if (i) children.push(h('br'))
        children.push(...inline(l))
      })
      nodes.push(h('p', children))
    }
  }
  return nodes
}
</script>

<template>
  <div class="prose-digest">
    <component :is="() => render()" />
  </div>
</template>
