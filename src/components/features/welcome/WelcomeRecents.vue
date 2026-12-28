<script setup lang="ts">
import { FileText, X } from '@lucide/vue'
import { onMounted } from 'vue'
import UiButton from '@/components/ui/UiButton.vue'
import { basenameOf, dirnameOf, openPdfFromPath } from '@/composables/useOpenPdf'
import { refreshRecents, removeRecent, useRecents } from '@/composables/useRecents'

const { recents } = useRecents()

onMounted(refreshRecents)
</script>

<template>
  <section class="min-w-0">
    <h2 class="mb-2 text-sm font-semibold">Recent files</h2>
    <p v-if="recents.length === 0" class="border-t border-line py-3 text-sm text-fg-mute">
      The PDFs you open will be listed here.
    </p>
    <ul v-else class="border-t border-line">
      <li v-for="p in recents" :key="p" class="group flex items-center gap-1 border-b border-line">
        <button
          type="button"
          class="my-1 flex min-w-0 flex-1 items-center gap-3 rounded-control px-2 py-2 text-left hover:bg-hover"
          :title="p"
          @click="openPdfFromPath(p)"
        >
          <FileText :size="18" :stroke-width="1.75" class="shrink-0 text-fg-mute" aria-hidden="true" />
          <span class="flex min-w-0 flex-col">
            <span class="truncate text-sm font-medium">{{ basenameOf(p) }}</span>
            <span class="truncate text-xs text-fg-mute">{{ dirnameOf(p) }}</span>
          </span>
        </button>
        <UiButton
          variant="ghost"
          size="sm"
          icon
          :title="`Remove ${basenameOf(p)} from this list`"
          class="opacity-0 group-focus-within:opacity-100 group-hover:opacity-100"
          @click="removeRecent(p)"
        >
          <X :size="14" aria-hidden="true" />
        </UiButton>
      </li>
    </ul>
  </section>
</template>
