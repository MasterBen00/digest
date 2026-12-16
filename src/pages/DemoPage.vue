<script setup lang="ts">
import type { Digest } from '../../shared/types'
import DigestView from '../components/DigestView.vue'

const morning = Date.parse('2026-12-12T07:00:00+06:00')
const excerpts = {
  1: 'At dawn on Saturday we will unload the first boxes of books at the old ferry landing. The pop-up reading room will stay open until sunset. Volunteers can sign up at the welcome table.',
  2: 'The ferry landing gets a reading room this Saturday. Our illustrators will be there at 10 am to lead a sketch walk. Bring a pencil. We have paper for everyone.',
}
const common = {
  forwarded: false, unknownSender: false, status: 'summarised' as const,
  error: null, fromAddress: 'editor@example.invalid',
}
const digest: Digest = {
  id: 0, day: '2026-12-12', createdAt: morning, updatedAt: morning,
  model: 'sample', error: null, itemCount: 2,
  content: {
    intro: 'Two newsletters picked up the same riverside event. Follow either source below to see what it added to the story.',
    topStories: [{
      title: 'A day of books and drawing by the river',
      summary: 'A pop-up reading room opens at the ferry landing on Saturday. Join a sketch walk at 10 am or stay to read until sunset.',
      itemIds: [1, 2],
    }],
    topics: [{ topic: 'Arts & community', priority: true, itemIds: [1, 2] }],
    duplicates: [{ itemId: 2, bullet: 0, sameAs: { itemId: 1, bullet: 0 } }],
    windowStart: morning - 86_400_000, windowEnd: morning,
  },
  items: [
    {
      ...common, id: 1, receivedAt: morning - 5_400_000, wordCount: 315,
      newsletter: 'River Letters', subject: 'Books at the old ferry landing',
      summary: {
        tldr: 'The temporary library is looking for volunteers.',
        bullets: ['The reading room opens on Saturday.', 'Sign up at the welcome table before sunset.'],
        links: [], tags: ['Books', 'Volunteering'],
      },
    },
    {
      ...common, id: 2, receivedAt: morning - 1_800_000, wordCount: 420,
      newsletter: 'The Sketchbook', subject: 'Pack a pencil for Saturday',
      summary: {
        tldr: 'Local illustrators are hosting a drawing walk at the ferry landing.',
        bullets: ['The reading room opens on Saturday.', 'Meet at 10 am with a pencil. Paper is provided.'],
        links: [], tags: ['Drawing'],
      },
    },
  ],
}
</script>

<template>
  <div class="flex flex-wrap items-center justify-between gap-3">
    <p class="chip">Sample briefing · Fictional sources</p>
    <RouterLink to="/" class="btn btn-ghost btn-sm">Back to Digest</RouterLink>
  </div>
  <DigestView :digest="digest" :excerpts="excerpts" />
</template>
