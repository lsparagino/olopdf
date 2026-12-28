<script setup lang="ts">
import {
  ArrowLeft,
  Bookmark,
  LayoutGrid,
  PanelRight,
  Redo2,
  RotateCcwSquare,
  RotateCwSquare,
  Search,
  Type,
  Undo2,
} from '@lucide/vue'
import { useRouter } from 'vue-router'
import UiButton from '@/components/ui/UiButton.vue'
import { useEditHistory } from '@/composables/useEditHistory'
import { rotatePage } from '@/composables/usePageActions'
import { savePdf } from '@/composables/useSavePdf'
import { cancelTextPlacement, startTextPlacement } from '@/composables/useTextOverlay'
import { closeSearch, openSearch, useTextSearch } from '@/composables/useTextSearch'
import { usePdfStore } from '@/stores/pdf'

const emit = defineEmits<{ undo: []; redo: []; addBookmark: []; toggleOrganize: [] }>()
const panelOpen = defineModel<boolean>('panelOpen', { required: true })

const router = useRouter()
const pdf = usePdfStore()
const search = useTextSearch()
const { canUndo, canRedo, isDirty } = useEditHistory()

function onAddText() {
  if (pdf.pendingTextPlacement) cancelTextPlacement()
  else startTextPlacement()
}
</script>

<template>
  <div class="flex h-12 shrink-0 items-center gap-1 border-b border-line bg-panel px-2" role="toolbar" aria-label="Document">
    <UiButton variant="ghost" icon title="Back to start" @click="router.push({ name: 'welcome' })">
      <ArrowLeft :size="16" aria-hidden="true" />
    </UiButton>
    <span class="mx-1 h-5 w-px bg-line" />
    <UiButton variant="ghost" icon title="Undo (Ctrl+Z)" :disabled="!canUndo" @click="emit('undo')">
      <Undo2 :size="16" aria-hidden="true" />
    </UiButton>
    <UiButton variant="ghost" icon title="Redo (Ctrl+Y)" :disabled="!canRedo" @click="emit('redo')">
      <Redo2 :size="16" aria-hidden="true" />
    </UiButton>
    <span class="mx-1 h-5 w-px bg-line" />
    <UiButton variant="ghost" :pressed="pdf.pendingTextPlacement" :disabled="pdf.gridMode" title="Add text to a page" @click="onAddText">
      <Type :size="16" aria-hidden="true" />
      Add text
    </UiButton>
    <UiButton variant="ghost" :disabled="pdf.gridMode" title="Bookmark this page or the selected text" @mousedown.prevent @click="emit('addBookmark')">
      <Bookmark :size="16" aria-hidden="true" />
      Bookmark
    </UiButton>
    <span class="mx-1 h-5 w-px bg-line" />
    <UiButton variant="ghost" :pressed="pdf.gridMode" title="See all pages to reorder or delete them" @click="emit('toggleOrganize')">
      <LayoutGrid :size="16" aria-hidden="true" />
      Organize pages
    </UiButton>
    <UiButton variant="ghost" icon title="Rotate this page left" @click="rotatePage(pdf.currentPage, 'ccw')">
      <RotateCcwSquare :size="16" aria-hidden="true" />
    </UiButton>
    <UiButton variant="ghost" icon title="Rotate this page right" @click="rotatePage(pdf.currentPage, 'cw')">
      <RotateCwSquare :size="16" aria-hidden="true" />
    </UiButton>

    <div class="ml-auto flex items-center gap-1">
      <UiButton
        variant="ghost"
        icon
        data-search-toggle
        :disabled="pdf.gridMode"
        :pressed="search.visible.value"
        title="Find in document (Ctrl+F)"
        @click="search.visible.value ? closeSearch() : openSearch()"
      >
        <Search :size="16" aria-hidden="true" />
      </UiButton>
      <UiButton
        variant="ghost"
        icon
        :disabled="pdf.gridMode"
        :pressed="panelOpen"
        :title="panelOpen ? 'Hide bookmarks and added text' : 'Show bookmarks and added text'"
        @click="panelOpen = !panelOpen"
      >
        <PanelRight :size="16" aria-hidden="true" />
      </UiButton>
      <UiButton class="ml-1" :variant="isDirty ? 'primary' : 'default'" title="Save as a PDF (Ctrl+S)" @click="savePdf">Save…</UiButton>
    </div>
  </div>
</template>
