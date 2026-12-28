<script setup lang="ts">
// Floating toolbar that appears above a text selection in the canvas. Buttons: copy, bookmark.
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { Bookmark, Copy } from '@lucide/vue'
import UiButton from '@/components/ui/UiButton.vue'
import { toast } from '@/composables/useToast'

const emit = defineEmits<{ bookmark: [] }>()

const visible = ref(false)
const top = ref(0)
const left = ref(0)
const lastText = ref('')
const tbEl = ref<HTMLDivElement | null>(null)

function getCanvasSelection(): { range: Range; text: string } | null {
  const sel = window.getSelection()
  if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return null
  const range = sel.getRangeAt(0)
  // Any page's text layer will do — with the continuous flow there is one per
  // page, and a selection may even span two of them.
  const start =
    range.startContainer.nodeType === Node.ELEMENT_NODE
      ? (range.startContainer as Element)
      : range.startContainer.parentElement
  if (!start?.closest('.text-layer')) return null
  const text = sel.toString().trim()
  if (!text) return null
  return { range, text }
}

function showAtSelection() {
  const s = getCanvasSelection()
  if (!s) {
    hide()
    return
  }
  const rect = s.range.getBoundingClientRect()
  if (rect.width === 0 && rect.height === 0) {
    hide()
    return
  }
  lastText.value = s.text
  visible.value = true
  // Measure after toggling visibility so offsetWidth/Height are accurate.
  requestAnimationFrame(() => {
    const tb = tbEl.value
    if (!tb) return
    const tw = tb.offsetWidth
    const th = tb.offsetHeight
    let l = rect.left + rect.width / 2
    let t = rect.top - th - 10
    if (t < 8) t = rect.bottom + 10
    const minLeft = 8 + tw / 2
    const maxLeft = window.innerWidth - 8 - tw / 2
    if (l < minLeft) l = minLeft
    if (l > maxLeft) l = maxLeft
    left.value = l
    top.value = t
  })
}

function hide() {
  visible.value = false
  lastText.value = ''
}

function onMouseUp() {
  setTimeout(showAtSelection, 0)
}

// Scrolling is the primary interaction in the continuous viewer, so the toolbar
// follows the selection instead of hiding: it is position:fixed and placed from a
// live range rect, so re-running showAtSelection is all it takes. Throttled to
// one run per frame.
let raf: number | null = null
function onScroll() {
  if (!visible.value || raf !== null) return
  raf = requestAnimationFrame(() => {
    raf = null
    showAtSelection()
  })
}

function onSelectionChange() {
  const sel = window.getSelection()
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) hide()
}

async function copyText() {
  const text = lastText.value
  if (!text) return
  try {
    await navigator.clipboard.writeText(text)
    toast('Copied')
  } catch {
    toast("Couldn't copy the text", 'error')
  }
  hide()
}

function bookmark() {
  emit('bookmark')
  hide()
}

onMounted(() => {
  document.addEventListener('mouseup', onMouseUp)
  document.addEventListener('selectionchange', onSelectionChange)
  // Scroll doesn't bubble, so listen in the capture phase on the document —
  // whichever container scrolled, the toolbar has to track it.
  document.addEventListener('scroll', onScroll, true)
})

onBeforeUnmount(() => {
  document.removeEventListener('mouseup', onMouseUp)
  document.removeEventListener('selectionchange', onSelectionChange)
  document.removeEventListener('scroll', onScroll, true)
  if (raf !== null) cancelAnimationFrame(raf)
})
</script>

<template>
  <Teleport to="body">
    <div
      v-show="visible"
      ref="tbEl"
      class="fixed z-40 flex -translate-x-1/2 gap-0.5 rounded-card bg-surface p-1 shadow-float"
      :style="{ top: `${top}px`, left: `${left}px` }"
      @mousedown.prevent
    >
      <UiButton variant="ghost" size="sm" @click="copyText">
        <Copy :size="14" aria-hidden="true" />
        Copy
      </UiButton>
      <UiButton variant="ghost" size="sm" @click="bookmark">
        <Bookmark :size="14" aria-hidden="true" />
        Bookmark
      </UiButton>
    </div>
  </Teleport>
</template>
