<script setup lang="ts">
// Find-in-document bar at the top right of the viewer. Enter / Shift+Enter step
// through the matches; Esc or a click elsewhere closes it.
import { ChevronDown, ChevronUp, X } from '@lucide/vue'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import UiButton from '@/components/ui/UiButton.vue'
import { closeSearch, nextMatch, prevMatch, runSearch, useTextSearch } from '@/composables/useTextSearch'

const DEBOUNCE_MS = 160

const { matchCount, currentMatchIdx, visible, isSearching, focusRequests } = useTextSearch()
const inputEl = ref<HTMLInputElement | null>(null)
const barEl = ref<HTMLDivElement | null>(null)
const text = ref('')
// Between a keystroke and its search the count still belongs to the old text.
const pending = ref(false)
let debounceTimer: ReturnType<typeof setTimeout> | null = null

const status = computed(() => {
  if (!text.value.trim()) return ''
  if (pending.value || isSearching.value) return 'Searching…'
  if (matchCount.value === 0) return 'No matches'
  return `${currentMatchIdx.value + 1} of ${matchCount.value}`
})

watch(
  focusRequests,
  () => {
    inputEl.value?.focus()
    inputEl.value?.select()
  },
  { flush: 'post' },
)
watch(visible, (isVisible) => {
  if (!isVisible) reset()
})

function reset() {
  if (debounceTimer) clearTimeout(debounceTimer)
  debounceTimer = null
  pending.value = false
  text.value = ''
}

function searchNow(): Promise<void> {
  if (debounceTimer) clearTimeout(debounceTimer)
  debounceTimer = null
  pending.value = false
  return runSearch(text.value)
}

function onInput() {
  if (debounceTimer) clearTimeout(debounceTimer)
  pending.value = true
  debounceTimer = setTimeout(() => void searchNow(), DEBOUNCE_MS)
}

function onEnter(e: KeyboardEvent) {
  if (pending.value) void searchNow()
  else if (e.shiftKey) void prevMatch()
  else void nextMatch()
}

// The toolbar's own Find button is left out: it toggles the bar, and closing it
// here first would make that click open it again.
function onDocMouseDown(e: MouseEvent) {
  const target = e.target as Element | null
  if (!visible.value || !target) return
  if (barEl.value?.contains(target) || target.closest('[data-search-toggle]')) return
  closeSearch()
}

onMounted(() => document.addEventListener('mousedown', onDocMouseDown))
onBeforeUnmount(() => {
  document.removeEventListener('mousedown', onDocMouseDown)
  reset()
})
</script>

<template>
  <div
    v-if="visible"
    ref="barEl"
    role="search"
    class="absolute top-3 right-5 z-10 flex items-center gap-1 rounded-card bg-surface p-1.5 shadow-float"
    @mousedown.stop
    @keydown.esc.prevent.stop="closeSearch"
  >
    <input
      ref="inputEl"
      v-model="text"
      type="text"
      class="field h-7 w-56"
      placeholder="Find in document"
      aria-label="Find in document"
      spellcheck="false"
      @input="onInput"
      @keydown.enter.prevent="onEnter"
    />
    <span class="min-w-20 px-1 text-center text-xs text-fg-dim tabular-nums" role="status">{{ status }}</span>
    <UiButton variant="ghost" size="sm" icon title="Previous match (Shift+Enter)" :disabled="matchCount === 0" @click="prevMatch">
      <ChevronUp :size="16" aria-hidden="true" />
    </UiButton>
    <UiButton variant="ghost" size="sm" icon title="Next match (Enter)" :disabled="matchCount === 0" @click="nextMatch">
      <ChevronDown :size="16" aria-hidden="true" />
    </UiButton>
    <UiButton variant="ghost" size="sm" icon title="Close (Esc)" @click="closeSearch">
      <X :size="16" aria-hidden="true" />
    </UiButton>
  </div>
</template>
