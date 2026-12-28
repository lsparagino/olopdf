<script setup lang="ts">
import { computed, ref } from 'vue'
import EditorBookmarks from '@/components/features/editor/EditorBookmarks.vue'
import EditorTexts from '@/components/features/editor/EditorTexts.vue'
import { usePdfStore } from '@/stores/pdf'

type Tab = 'bookmarks' | 'texts'

const WIDTH_KEY = 'olopdf:right-sidebar-width'
const WIDTH_MIN = 220
const WIDTH_MAX = 520
const WIDTH_DEFAULT = 280
const WIDTH_STEP = 20

const pdf = usePdfStore()
const tab = defineModel<Tab>('tab', { default: 'bookmarks' })
const width = ref(loadWidth())

const tabs = computed(() => [
  { key: 'bookmarks' as const, label: 'Bookmarks', count: pdf.bookmarks.length },
  { key: 'texts' as const, label: 'Added text', count: pdf.textAnnotations.length + pdf.repeatTexts.length },
])

function clampWidth(value: number): number {
  return Math.max(WIDTH_MIN, Math.min(WIDTH_MAX, value))
}

function loadWidth(): number {
  const stored = Number(localStorage.getItem(WIDTH_KEY))
  return stored > 0 ? clampWidth(stored) : WIDTH_DEFAULT
}

function setWidth(value: number) {
  width.value = clampWidth(value)
  localStorage.setItem(WIDTH_KEY, String(width.value))
}

function onResizeStart(e: PointerEvent) {
  if (e.button !== 0) return
  const handle = e.currentTarget as HTMLElement
  const startX = e.clientX
  const startWidth = width.value
  // Captured, so the drag keeps going over the page area and outside the window.
  handle.setPointerCapture(e.pointerId)
  function onMove(ev: PointerEvent) {
    width.value = clampWidth(startWidth - (ev.clientX - startX))
  }
  function onEnd() {
    handle.removeEventListener('pointermove', onMove)
    setWidth(width.value)
  }
  handle.addEventListener('pointermove', onMove)
  handle.addEventListener('lostpointercapture', onEnd, { once: true })
}
</script>

<template>
  <aside class="relative flex min-h-0 shrink-0 flex-col border-l border-line bg-panel" :style="{ width: `${width}px` }">
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Panel width"
      :aria-valuenow="width"
      :aria-valuemin="WIDTH_MIN"
      :aria-valuemax="WIDTH_MAX"
      tabindex="0"
      class="absolute inset-y-0 -left-1 z-10 w-2 cursor-ew-resize touch-none transition-colors duration-150 hover:bg-accent/40 active:bg-accent/60"
      @pointerdown.prevent="onResizeStart"
      @keydown.left.prevent.stop="setWidth(width + WIDTH_STEP)"
      @keydown.right.prevent.stop="setWidth(width - WIDTH_STEP)"
    />
    <div class="flex h-10 shrink-0 gap-4 border-b border-line px-4" role="tablist">
      <button
        v-for="t in tabs"
        :key="t.key"
        type="button"
        role="tab"
        :aria-selected="tab === t.key"
        class="-mb-px border-b-2 text-sm whitespace-nowrap"
        :class="tab === t.key ? 'border-accent font-medium' : 'border-transparent text-fg-dim hover:text-fg'"
        @click="tab = t.key"
      >
        {{ t.label }}
        <span v-if="t.count > 0" class="ml-0.5 text-xs text-fg-mute tabular-nums">{{ t.count }}</span>
      </button>
    </div>
    <EditorBookmarks v-if="tab === 'bookmarks'" />
    <EditorTexts v-else />
  </aside>
</template>
