<script setup lang="ts">
// Everything the user has typed onto the document, in reading order.
import { Trash2 } from '@lucide/vue'
import { computed } from 'vue'
import UiButton from '@/components/ui/UiButton.vue'
import { gotoPage } from '@/composables/usePageActions'
import { waitForPage } from '@/composables/usePdfRenderer'
import { editAnnotation, removeAnnotation } from '@/composables/useTextOverlay'
import { usePdfStore, type TextAnnotation } from '@/stores/pdf'

interface TextItem {
  ann: TextAnnotation
  isRepeat: boolean
  uiIdx: number
}

const pdf = usePdfStore()

const items = computed<TextItem[]>(() => {
  const repeats = pdf.repeatTexts.map((ann) => ({ ann, isRepeat: true, uiIdx: -1 }))
  const perPage = pdf.textAnnotations.map((ann) => ({
    ann,
    isRepeat: false,
    uiIdx: pdf.pageOrder.indexOf(ann.pageOriginalIdx ?? -1),
  }))
  perPage.sort((a, b) => a.uiIdx - b.uiIdx || a.ann.y - b.ann.y || a.ann.x - b.ann.x)
  return [...repeats, ...perPage]
})

async function edit(item: TextItem) {
  if (pdf.gridMode) pdf.toggleGridMode(false)
  const uiIdx = item.isRepeat ? pdf.currentPage : item.uiIdx
  if (uiIdx < 0) return
  await gotoPage(uiIdx, 'auto')
  // The overlay this text lives in only exists once its page is painted.
  await waitForPage(uiIdx)
  editAnnotation(item.ann, item.isRepeat, uiIdx)
}
</script>

<template>
  <p v-if="items.length === 0" class="p-4 text-sm text-fg-mute">
    Text you add to the pages is listed here. Choose Add text, then click on a page.
  </p>
  <ul v-else class="min-h-0 flex-1 overflow-y-auto p-2">
    <li v-for="(item, i) in items" :key="i" class="group flex items-start rounded-control hover:bg-hover">
      <button type="button" class="flex min-w-0 flex-1 flex-col rounded-control px-2 py-1.5 text-left" @click="edit(item)">
        <span class="line-clamp-3 w-full text-sm break-words">{{ item.ann.text }}</span>
        <span class="text-xs text-fg-mute tabular-nums">{{ item.isRepeat ? 'Every page' : `Page ${item.uiIdx + 1}` }}</span>
      </button>
      <UiButton
        variant="ghost"
        size="sm"
        icon
        title="Remove"
        class="m-1 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100"
        @click="removeAnnotation(item.ann, item.isRepeat)"
      >
        <Trash2 :size="14" aria-hidden="true" />
      </UiButton>
    </li>
  </ul>
</template>
