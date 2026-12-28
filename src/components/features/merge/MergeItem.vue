<script setup lang="ts">
import { ArrowDown, ArrowUp, GripVertical, LoaderCircle, LockOpen, Wrench, X } from '@lucide/vue'
import UiButton from '@/components/ui/UiButton.vue'
import type { MergeFile } from '@/stores/pdf'
import { formatBytes } from '@/utils/pdf'

defineProps<{ file: MergeFile; position: number; isFirst: boolean; isLast: boolean }>()

const emit = defineEmits<{ remove: []; move: [delta: 1 | -1] }>()
</script>

<template>
  <li
    class="merge-item group flex items-center gap-3 border-b border-line py-2.5 pr-2 pl-1"
    :class="{ 'bg-danger-soft': file.status === 'error' }"
    draggable="true"
  >
    <GripVertical :size="16" class="shrink-0 cursor-grab text-fg-mute" aria-hidden="true" />
    <span class="w-5 shrink-0 text-right text-sm text-fg-mute tabular-nums">{{ position }}</span>
    <div class="flex min-w-0 flex-1 flex-col">
      <span class="truncate text-sm font-medium" :title="file.name">{{ file.name }}</span>
      <span v-if="file.status === 'checking'" class="flex items-center gap-1.5 text-xs text-fg-mute">
        <LoaderCircle :size="12" class="animate-spin" aria-hidden="true" />
        Checking…
      </span>
      <span v-else-if="file.status === 'error'" class="text-xs break-words text-danger-ink select-text">
        Can't be merged: {{ file.error }}
      </span>
      <span v-else class="flex flex-wrap items-center gap-x-2.5 text-xs text-fg-mute tabular-nums">
        {{ file.pageCount }} {{ file.pageCount === 1 ? 'page' : 'pages' }}, {{ formatBytes(file.bytes.byteLength) }}
        <span
          v-if="file.unlocked"
          class="inline-flex items-center gap-1 text-warn-ink"
          title="This PDF had an owner password restricting editing or copying. The restriction is removed in the merged file."
        >
          <LockOpen :size="12" aria-hidden="true" />
          Unlocked
        </span>
        <span
          v-if="file.repaired"
          class="inline-flex items-center gap-1 text-warn-ink"
          title="This PDF's page structure was damaged. OloPDF rebuilt it so the file can be merged."
        >
          <Wrench :size="12" aria-hidden="true" />
          Repaired
        </span>
      </span>
    </div>
    <div class="flex shrink-0">
      <UiButton variant="ghost" size="sm" icon :title="`Move ${file.name} up`" :disabled="isFirst" @click="emit('move', -1)">
        <ArrowUp :size="15" aria-hidden="true" />
      </UiButton>
      <UiButton variant="ghost" size="sm" icon :title="`Move ${file.name} down`" :disabled="isLast" @click="emit('move', 1)">
        <ArrowDown :size="15" aria-hidden="true" />
      </UiButton>
      <UiButton variant="ghost" size="sm" icon :title="`Remove ${file.name}`" @click="emit('remove')">
        <X :size="15" aria-hidden="true" />
      </UiButton>
    </div>
  </li>
</template>

<style scoped>
.merge-item.dragging {
  opacity: 0.4;
}
.merge-item.drop-before {
  box-shadow: inset 0 2px 0 var(--color-accent);
}
.merge-item.drop-after {
  box-shadow: inset 0 -2px 0 var(--color-accent);
}
</style>
