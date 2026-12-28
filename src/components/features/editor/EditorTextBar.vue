<script setup lang="ts">
// Formatting controls for the text being typed on a page, and the prompt shown
// while the app waits for a click to place one. Focus may move in here without
// ending the edit — see the [data-text-bar] check in useTextOverlay.
import { Bold, Italic, Underline } from '@lucide/vue'
import { computed, ref, watch } from 'vue'
import UiButton from '@/components/ui/UiButton.vue'
import { useEditorRefs } from '@/composables/useEditorRefs'
import {
  cancelEditor,
  cancelTextPlacement,
  commitEditor,
  refocusEditor,
  setEditingRepeat,
  TEXT_SIZE_MAX,
  TEXT_SIZE_MIN,
  updateEditingStyle,
  useTextEditing,
} from '@/composables/useTextOverlay'
import { usePdfStore } from '@/stores/pdf'
import type { FontFamily } from '@/utils/pdf'

const FONTS: Array<{ value: FontFamily; label: string }> = [
  { value: 'helvetica', label: 'Helvetica' },
  { value: 'times', label: 'Times' },
  { value: 'courier', label: 'Courier' },
]
const STYLES = [
  { key: 'bold', icon: Bold, title: 'Bold (Ctrl+B)' },
  { key: 'italic', icon: Italic, title: 'Italic (Ctrl+I)' },
  { key: 'underline', icon: Underline, title: 'Underline (Ctrl+U)' },
] as const
const BAR_CLEARANCE_PX = 72

const pdf = usePdfStore()
const { editing } = useTextEditing()
const { canvasWrap } = useEditorRefs()
const draft = computed(() => editing.value?.draft)
const atBottom = ref(false)

// Moves out of the way when the text sits where the bar would be. Decided once
// per edit, so the bar doesn't hop around while typing.
watch(
  () => editing.value !== null,
  (isOpen) => {
    const wrap = canvasWrap.value
    const el = isOpen ? wrap?.querySelector('.inline-text-editor') : null
    atBottom.value = !!wrap && !!el && el.getBoundingClientRect().top - wrap.getBoundingClientRect().top < BAR_CLEARANCE_PX
  },
  { flush: 'post' },
)

function onSize(e: Event) {
  const input = e.target as HTMLInputElement
  const size = Math.round(Number(input.value))
  if (size >= TEXT_SIZE_MIN && size <= TEXT_SIZE_MAX) updateEditingStyle({ size })
}
function onSizeDone(e: Event) {
  const input = e.target as HTMLInputElement
  input.value = String(draft.value?.size ?? input.value)
}
function onFont(e: Event) {
  updateEditingStyle({ font: (e.target as HTMLSelectElement).value as FontFamily })
  refocusEditor()
}
function onStyle(key: 'bold' | 'italic' | 'underline') {
  updateEditingStyle({ [key]: !draft.value?.[key] })
  refocusEditor()
}
</script>

<template>
  <div
    v-if="editing || pdf.pendingTextPlacement"
    data-text-bar
    class="absolute left-1/2 z-10 flex -translate-x-1/2 items-center gap-2 rounded-card bg-surface p-1.5 text-sm whitespace-nowrap shadow-float"
    :class="atBottom && editing ? 'bottom-3' : 'top-3'"
    @keydown.esc.stop="editing ? cancelEditor() : cancelTextPlacement()"
  >
    <template v-if="draft && editing">
      <select class="field h-7 px-1.5" aria-label="Font" :value="draft.font" @change="onFont">
        <option v-for="f in FONTS" :key="f.value" :value="f.value">{{ f.label }}</option>
      </select>
      <input
        type="number"
        class="field h-7 w-16 px-1.5"
        aria-label="Text size"
        :min="TEXT_SIZE_MIN"
        :max="TEXT_SIZE_MAX"
        :value="draft.size"
        @input="onSize"
        @change="onSizeDone"
        @keydown.enter="commitEditor"
      />
      <input
        type="color"
        class="text-color"
        aria-label="Text colour"
        title="Text colour"
        :value="draft.color"
        @input="updateEditingStyle({ color: ($event.target as HTMLInputElement).value })"
      />
      <div class="flex">
        <UiButton
          v-for="s in STYLES"
          :key="s.key"
          variant="ghost"
          size="sm"
          icon
          :title="s.title"
          :pressed="draft[s.key]"
          @mousedown.prevent
          @click="onStyle(s.key)"
        >
          <component :is="s.icon" :size="15" aria-hidden="true" />
        </UiButton>
      </div>
      <label class="flex items-center gap-1.5 px-1" title="Useful for headers and footers">
        <input
          type="checkbox"
          class="size-4 accent-accent"
          :checked="editing.isRepeat"
          @change="setEditingRepeat(($event.target as HTMLInputElement).checked)"
        />
        On every page
      </label>
      <UiButton size="sm" variant="ghost" title="Cancel (Esc)" @mousedown.prevent @click="cancelEditor">Cancel</UiButton>
      <UiButton size="sm" variant="primary" title="Done (Enter)" @mousedown.prevent @click="commitEditor">Done</UiButton>
    </template>
    <template v-else>
      <span class="pl-2">Click on a page where the text should go</span>
      <UiButton size="sm" variant="ghost" @click="cancelTextPlacement">Cancel</UiButton>
    </template>
  </div>
</template>

<style scoped>
.text-color {
  width: 28px;
  height: 28px;
  padding: 3px;
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-control);
  background: var(--color-surface);
}
.text-color::-webkit-color-swatch-wrapper {
  padding: 0;
}
.text-color::-webkit-color-swatch {
  border: 0;
  border-radius: 3px;
}
</style>
