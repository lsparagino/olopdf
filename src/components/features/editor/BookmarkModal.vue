<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import UiButton from '@/components/ui/UiButton.vue'
import UiDialog from '@/components/ui/UiDialog.vue'
import { recordEdit } from '@/composables/useEditHistory'
import { usePdfStore } from '@/stores/pdf'

const MAX_SUGGESTED_TITLE = 80

const open = defineModel<boolean>('open', { default: false })
const emit = defineEmits<{ added: [] }>()

const pdf = usePdfStore()
const title = ref('')

// The captured selection knows which page it came from, and that is the page the
// bookmark belongs to. pdf.currentPage is derived from the scroll position, so by
// the time the modal is open it is simply whichever row the flow settled on.
const pageNumber = computed(() => {
  const origIdx = pdf.capturedSelection?.pageOriginalIdx
  return (origIdx !== undefined ? pdf.pageOrder.indexOf(origIdx) : pdf.currentPage) + 1
})

watch(open, (isOpen) => {
  if (isOpen) title.value = pdf.capturedSelection?.text.slice(0, MAX_SUGGESTED_TITLE) ?? ''
  else pdf.capturedSelection = null
})

function add() {
  const trimmed = title.value.trim()
  if (!trimmed) return
  const sel = pdf.capturedSelection
  pdf.addBookmark({
    title: trimmed,
    pageOriginalIdx: sel?.pageOriginalIdx ?? pdf.pageOrder[pdf.currentPage],
    level: 0,
    ...(sel ? { x: sel.x, y: sel.y } : {}),
  })
  recordEdit()
  open.value = false
  emit('added')
}
</script>

<template>
  <UiDialog v-model:open="open" title="Add a bookmark">
    <div class="flex flex-col gap-1.5">
      <label for="bookmark-title" class="text-sm font-medium">Title</label>
      <input id="bookmark-title" v-model="title" type="text" class="field" autofocus @keydown.enter.prevent="add" />
      <p class="text-xs text-fg-mute">
        {{ pdf.capturedSelection ? `Goes to the selected text on page ${pageNumber}.` : `Goes to the top of page ${pageNumber}.` }}
      </p>
    </div>
    <template #actions>
      <UiButton variant="ghost" @click="open = false">Cancel</UiButton>
      <UiButton variant="primary" :disabled="!title.trim()" @click="add">Add bookmark</UiButton>
    </template>
  </UiDialog>
</template>
