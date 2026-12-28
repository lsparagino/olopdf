<script setup lang="ts">
import {
  ChevronLeft,
  ChevronRight,
  Columns2,
  Hand,
  Maximize,
  Minus,
  MoveHorizontal,
  Plus,
  RectangleVertical,
  TextCursor,
  UnfoldHorizontal,
} from '@lucide/vue'
import { computed, ref, watch } from 'vue'
import UiButton from '@/components/ui/UiButton.vue'
import UiSegmented, { type SegmentedOption } from '@/components/ui/UiSegmented.vue'
import { useEditorRefs } from '@/composables/useEditorRefs'
import { usePdfStore, type InteractionMode, type ViewMode } from '@/stores/pdf'

const emit = defineEmits<{
  goto: [uiIdx: number]
  step: [delta: 1 | -1]
  zoomIn: []
  zoomOut: []
  fitWidth: []
  fitPage: []
  viewMode: [mode: ViewMode]
  toggleGap: []
}>()

const MODES: SegmentedOption<InteractionMode>[] = [
  { value: 'select', label: 'Select text', icon: TextCursor },
  { value: 'pan', label: 'Move the page by dragging', icon: Hand },
]
const VIEWS: SegmentedOption<ViewMode>[] = [
  { value: 'single', label: 'One page at a time', icon: RectangleVertical },
  { value: 'double', label: 'Two pages side by side', icon: Columns2 },
]

const pdf = usePdfStore()
const { zoomLabel } = useEditorRefs()

const total = computed(() => pdf.pageOrder.length)
const isDouble = computed(() => pdf.viewMode === 'double')
const firstShown = computed(() => (isDouble.value ? pdf.currentPage - (pdf.currentPage % 2) : pdf.currentPage))
const lastShown = computed(() => Math.min(firstShown.value + (isDouble.value ? 1 : 0), total.value - 1))

const pageInput = ref('')
watch(firstShown, (idx) => (pageInput.value = String(idx + 1)), { immediate: true })

function onPageSubmit(e: Event) {
  const wanted = Number.parseInt(pageInput.value, 10)
  if (Number.isFinite(wanted)) emit('goto', Math.max(1, Math.min(total.value, wanted)) - 1)
  pageInput.value = String(firstShown.value + 1)
  ;(e.target as HTMLElement).blur()
}
</script>

<template>
  <div class="flex h-10 shrink-0 items-center gap-3 border-t border-line bg-panel px-2 text-sm text-fg-dim tabular-nums">
    <UiSegmented v-model="pdf.interactionMode" :options="MODES" label="What dragging does" icon-only />

    <div class="mx-auto flex items-center gap-1">
      <UiButton variant="ghost" size="sm" icon title="Previous page" :disabled="firstShown <= 0" @click="emit('step', -1)">
        <ChevronLeft :size="16" aria-hidden="true" />
      </UiButton>
      <label class="flex items-center gap-1.5">
        Page
        <input
          v-model="pageInput"
          type="text"
          inputmode="numeric"
          class="field h-[26px] w-12 px-1 text-center"
          aria-label="Go to page"
          @focus="($event.target as HTMLInputElement).select()"
          @change="onPageSubmit"
          @keydown.enter="onPageSubmit"
          @keydown.esc="($event.target as HTMLElement).blur()"
        />
      </label>
      <span class="whitespace-nowrap">
        <template v-if="lastShown > firstShown">and {{ lastShown + 1 }}</template>
        of {{ total }}
      </span>
      <UiButton variant="ghost" size="sm" icon title="Next page" :disabled="lastShown >= total - 1" @click="emit('step', 1)">
        <ChevronRight :size="16" aria-hidden="true" />
      </UiButton>
    </div>

    <div class="flex items-center gap-1">
      <UiButton variant="ghost" size="sm" icon title="Zoom out (Ctrl+-)" @click="emit('zoomOut')">
        <Minus :size="16" aria-hidden="true" />
      </UiButton>
      <span class="w-11 text-center">{{ zoomLabel }}</span>
      <UiButton variant="ghost" size="sm" icon title="Zoom in (Ctrl++)" @click="emit('zoomIn')">
        <Plus :size="16" aria-hidden="true" />
      </UiButton>
      <UiButton variant="ghost" size="sm" icon title="Fit to width" :pressed="pdf.fitMode === 'width'" @click="emit('fitWidth')">
        <MoveHorizontal :size="16" aria-hidden="true" />
      </UiButton>
      <UiButton variant="ghost" size="sm" icon title="Fit the whole page (Ctrl+0)" :pressed="pdf.fitMode === 'page'" @click="emit('fitPage')">
        <Maximize :size="16" aria-hidden="true" />
      </UiButton>
      <span class="mx-1 h-5 w-px bg-line" />
      <UiButton
        v-if="isDouble"
        variant="ghost"
        size="sm"
        icon
        title="Space between the two pages"
        :pressed="pdf.doublePageGap"
        @click="emit('toggleGap')"
      >
        <UnfoldHorizontal :size="16" aria-hidden="true" />
      </UiButton>
      <UiSegmented
        :model-value="pdf.viewMode"
        :options="VIEWS"
        label="Page layout"
        icon-only
        @update:model-value="emit('viewMode', $event)"
      />
    </div>
  </div>
</template>
