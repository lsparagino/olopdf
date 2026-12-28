<script setup lang="ts">
// The document outline. Order follows the pages (page, then position on it), so
// the only thing to arrange by hand is how deep each entry sits: with the
// buttons, or by dragging a row sideways.
import { IndentDecrease, IndentIncrease, Pencil, Trash2 } from '@lucide/vue'
import { nextTick, ref } from 'vue'
import UiButton from '@/components/ui/UiButton.vue'
import { gotoBookmark } from '@/composables/useBookmarks'
import { offerUndo, recordEdit } from '@/composables/useEditHistory'
import { usePdfStore, type Bookmark } from '@/stores/pdf'

const INDENT_PX = 16
const BASE_PADDING_PX = 8
const DRAG_THRESHOLD_PX = 4

const pdf = usePdfStore()
const editingIdx = ref<number | null>(null)
const editingTitle = ref('')
const drag = ref<{ idx: number; level: number } | null>(null)
let suppressClick = false

function maxLevelAt(idx: number): number {
  return idx <= 0 ? 0 : pdf.bookmarks[idx - 1].level + 1
}
function shownLevel(idx: number, b: Bookmark): number {
  return drag.value?.idx === idx ? drag.value.level : b.level
}
function pageLabel(b: Bookmark): string {
  const ui = pdf.pageOrder.indexOf(b.pageOriginalIdx)
  return ui >= 0 ? String(ui + 1) : ''
}

function setLevel(idx: number, level: number) {
  pdf.setBookmarkLevel(idx, level)
  recordEdit()
}

function remove(idx: number) {
  pdf.removeBookmark(idx)
  recordEdit()
  offerUndo('Bookmark removed')
}

function open(b: Bookmark) {
  if (!suppressClick) void gotoBookmark(b)
}

function onMouseDown(e: MouseEvent, idx: number) {
  if (e.button !== 0 || editingIdx.value !== null) return
  const startX = e.clientX
  const startLevel = pdf.bookmarks[idx].level
  suppressClick = false

  function onMove(ev: MouseEvent) {
    const dx = ev.clientX - startX
    if (!drag.value && Math.abs(dx) < DRAG_THRESHOLD_PX) return
    suppressClick = true
    const wanted = startLevel + Math.round(dx / INDENT_PX)
    drag.value = { idx, level: Math.max(0, Math.min(maxLevelAt(idx), wanted)) }
  }
  function onUp() {
    document.removeEventListener('mousemove', onMove)
    document.removeEventListener('mouseup', onUp)
    window.removeEventListener('blur', onUp)
    const level = drag.value?.level
    drag.value = null
    if (level !== undefined && level !== startLevel) setLevel(idx, level)
  }
  document.addEventListener('mousemove', onMove)
  document.addEventListener('mouseup', onUp)
  window.addEventListener('blur', onUp)
}

function startRename(idx: number) {
  editingIdx.value = idx
  editingTitle.value = pdf.bookmarks[idx].title
  void nextTick(() => {
    const input = document.querySelector<HTMLInputElement>('[data-bookmark-rename]')
    input?.focus()
    input?.select()
  })
}

function finishRename(keep: boolean) {
  const idx = editingIdx.value
  // Escape also blurs the field, which lands here a second time.
  if (idx === null) return
  editingIdx.value = null
  if (!keep) return
  pdf.renameBookmark(idx, editingTitle.value)
  recordEdit()
}
</script>

<template>
  <p v-if="pdf.bookmarks.length === 0" class="p-4 text-sm text-fg-mute">
    No bookmarks yet. Select some text and choose Bookmark to mark that spot, or use it without a selection to mark the page.
  </p>
  <ul v-else class="min-h-0 flex-1 overflow-y-auto p-2">
    <li
      v-for="(b, i) in pdf.bookmarks"
      :key="i"
      class="group relative flex min-h-8 items-center rounded-control hover:bg-hover"
      :class="{ 'bg-accent-soft': drag?.idx === i }"
    >
      <input
        v-if="editingIdx === i"
        v-model="editingTitle"
        data-bookmark-rename
        type="text"
        class="field my-0.5 h-7 min-w-0 flex-1"
        aria-label="Bookmark title"
        @blur="finishRename(true)"
        @keydown.enter.prevent="finishRename(true)"
        @keydown.esc.prevent.stop="finishRename(false)"
      />
      <template v-else>
        <button
          type="button"
          class="flex min-w-0 flex-1 items-baseline gap-3 rounded-control py-1.5 pr-2 text-left text-sm transition-[padding] duration-150"
          :style="{ paddingLeft: `${BASE_PADDING_PX + shownLevel(i, b) * INDENT_PX}px` }"
          @mousedown="onMouseDown($event, i)"
          @click="open(b)"
          @dblclick="startRename(i)"
        >
          <span class="min-w-0 flex-1 break-words">{{ b.title }}</span>
          <span class="shrink-0 text-xs text-fg-mute tabular-nums">{{ pageLabel(b) }}</span>
        </button>
        <div
          v-if="!drag"
          class="absolute top-0.5 right-0.5 flex rounded-control bg-surface opacity-0 shadow-page group-focus-within:opacity-100 group-hover:opacity-100"
        >
          <UiButton variant="ghost" size="sm" icon title="Move out one level" :disabled="b.level === 0" @click="setLevel(i, b.level - 1)">
            <IndentDecrease :size="14" aria-hidden="true" />
          </UiButton>
          <UiButton variant="ghost" size="sm" icon title="Put under the bookmark above" :disabled="b.level >= maxLevelAt(i)" @click="setLevel(i, b.level + 1)">
            <IndentIncrease :size="14" aria-hidden="true" />
          </UiButton>
          <UiButton variant="ghost" size="sm" icon title="Rename" @click="startRename(i)">
            <Pencil :size="14" aria-hidden="true" />
          </UiButton>
          <UiButton variant="ghost" size="sm" icon title="Remove" @click="remove(i)">
            <Trash2 :size="14" aria-hidden="true" />
          </UiButton>
        </div>
      </template>
    </li>
  </ul>
</template>
