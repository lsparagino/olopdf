<script setup lang="ts">
import { FileStack, Plus } from '@lucide/vue'
import { computed } from 'vue'
import MergeItem from '@/components/features/merge/MergeItem.vue'
import ScreenHeader from '@/components/layout/ScreenHeader.vue'
import UiButton from '@/components/ui/UiButton.vue'
import UiEmptyState from '@/components/ui/UiEmptyState.vue'
import { useFileDrop } from '@/composables/useFileDrop'
import {
  appendFilesFromDrop,
  moveMergeItem,
  performMerge,
  pickAndAppendFiles,
  removeFailedMergeFiles,
  removeMergeFile,
} from '@/composables/useMerge'
import { createPageDragHandlers } from '@/composables/useThumbnails'
import { usePdfStore } from '@/stores/pdf'

const pdf = usePdfStore()

const { isOver, dropHandlers } = useFileDrop((files) => void appendFilesFromDrop(files))
const reorder = createPageDragHandlers('y', moveMergeItem)

const failedCount = computed(() => pdf.mergeFiles.filter((f) => f.status === 'error').length)
const checking = computed(() => pdf.mergeFiles.some((f) => f.status === 'checking'))
const totalPages = computed(() =>
  pdf.mergeFiles.reduce((n, f) => n + (f.status === 'ready' ? (f.pageCount ?? 0) : 0), 0),
)
const summary = computed(() => {
  if (failedCount.value > 0) {
    return failedCount.value === 1
      ? "1 file can't be merged. Its row says why."
      : `${failedCount.value} files can't be merged. Their rows say why.`
  }
  if (checking.value) return 'Checking files…'
  if (pdf.mergeFiles.length < 2) return 'Add at least one more PDF to merge.'
  return `${pdf.mergeFiles.length} files, ${totalPages.value} pages in total`
})
const canMerge = computed(() => pdf.mergeFiles.length > 1 && !checking.value && failedCount.value === 0)

// moveMergeItem takes the gap to drop into, counted before the item is lifted out.
function onStep(idx: number, delta: 1 | -1) {
  moveMergeItem(idx, delta === 1 ? idx + 2 : idx - 1)
}
</script>

<template>
  <section class="flex h-full flex-col" v-on="dropHandlers">
    <ScreenHeader title="Merge PDFs">
      <UiButton v-if="pdf.mergeFiles.length > 0" @click="pickAndAppendFiles">
        <Plus :size="16" aria-hidden="true" />
        Add PDFs
      </UiButton>
    </ScreenHeader>

    <div v-if="pdf.mergeFiles.length === 0" class="grid flex-1 place-items-center p-6">
      <UiEmptyState
        :icon="FileStack"
        title="Add the PDFs you want to join"
        hint="Drop them here or pick them. You can change their order before merging."
      >
        <UiButton variant="primary" @click="pickAndAppendFiles">Choose PDFs</UiButton>
      </UiEmptyState>
    </div>

    <template v-else>
      <div class="min-h-0 flex-1 overflow-y-auto">
        <ol class="mx-auto max-w-[760px] px-6 py-4">
          <MergeItem
            v-for="(file, i) in pdf.mergeFiles"
            :key="file.id"
            :file="file"
            :position="i + 1"
            :is-first="i === 0"
            :is-last="i === pdf.mergeFiles.length - 1"
            @remove="removeMergeFile(file.id)"
            @move="onStep(i, $event)"
            @dragstart="reorder.onDragStart($event, i)"
            @dragend="reorder.onDragEnd"
            @dragover="reorder.onDragOver($event, i)"
            @dragleave="reorder.onDragLeave"
            @drop="reorder.onDrop($event, i, 'y')"
          />
        </ol>
      </div>
      <footer class="shrink-0 border-t border-line bg-panel">
        <div class="mx-auto flex h-14 max-w-[760px] items-center gap-3 px-6">
          <p class="flex-1 text-sm tabular-nums" :class="failedCount > 0 ? 'text-danger-ink' : 'text-fg-dim'" role="status">
            {{ summary }}
          </p>
          <UiButton v-if="failedCount > 0" @click="removeFailedMergeFiles">
            {{ failedCount === 1 ? 'Remove that file' : 'Remove those files' }}
          </UiButton>
          <UiButton variant="primary" :disabled="!canMerge" @click="performMerge">Merge and save…</UiButton>
        </div>
      </footer>
    </template>

    <div
      v-if="isOver"
      class="pointer-events-none fixed inset-x-3 top-24 bottom-3 grid place-items-center rounded-card border-2 border-dashed border-accent bg-accent-soft"
    >
      <p class="text-lg font-semibold text-accent-ink">Drop to add to the list</p>
    </div>
  </section>
</template>
