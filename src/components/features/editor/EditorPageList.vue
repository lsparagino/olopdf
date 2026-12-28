<script setup lang="ts">
// The document's pages as thumbnails: a strip beside the viewer, or a full grid
// for reordering. Both drag, delete and move the same way.
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import PageThumb from '@/components/features/editor/PageThumb.vue'
import { deletePage, movePage } from '@/composables/usePageActions'
import { createPageDragHandlers } from '@/composables/useThumbnails'
import { PDF_CONFIG, usePdfStore } from '@/stores/pdf'

const props = defineProps<{ variant: 'sidebar' | 'grid' }>()
const emit = defineEmits<{ open: [uiIdx: number] }>()

const pdf = usePdfStore()
const scrollerEl = ref<HTMLElement | null>(null)

const axis = computed(() => (props.variant === 'grid' ? 'x' : 'y'))
const drag = createPageDragHandlers(axis.value, (src, dest) => void movePage(src, dest))
const targetWidth = computed(() =>
  props.variant === 'grid' ? PDF_CONFIG.GRID_THUMB_TARGET_WIDTH : PDF_CONFIG.THUMB_TARGET_WIDTH,
)

// Only once the current page has left the visible part: it follows the reader's
// scrolling, and recentring every time would make the strip impossible to browse.
function revealCurrentPage() {
  const list = scrollerEl.value
  const thumb = list?.querySelector<HTMLElement>(`[data-ui-idx="${pdf.currentPage}"]`)
  if (!list || !thumb) return
  const offset = thumb.offsetTop - list.scrollTop
  if (offset >= 0 && offset + thumb.clientHeight <= list.clientHeight) return
  list.scrollTop = thumb.offsetTop - list.clientHeight / 2 + thumb.clientHeight / 2
}

async function onMove(uiIdx: number, delta: 1 | -1) {
  const target = uiIdx + delta
  if (target < 0 || target >= pdf.pageOrder.length) return
  await movePage(uiIdx, delta === 1 ? uiIdx + 2 : uiIdx - 1)
  await nextTick()
  scrollerEl.value?.querySelector<HTMLElement>(`[data-ui-idx="${target}"] button`)?.focus()
}

watch(() => pdf.currentPage, revealCurrentPage)
onMounted(revealCurrentPage)
</script>

<template>
  <div ref="scrollerEl" data-thumb-scroller class="relative min-h-0 flex-1 overflow-y-auto">
    <TransitionGroup
      tag="div"
      name="page-reorder"
      :class="variant === 'grid' ? 'grid grid-cols-[repeat(auto-fill,minmax(170px,1fr))] gap-3 p-5' : 'flex flex-col gap-1 p-2'"
    >
      <PageThumb
        v-for="(origIdx, ui) in pdf.pageOrder"
        :key="origIdx"
        :ui-idx="ui"
        :orig-idx="origIdx"
        :active="ui === pdf.currentPage"
        :target-width="targetWidth"
        :variant="variant"
        @open="emit('open', ui)"
        @delete="deletePage(ui)"
        @move="onMove(ui, $event)"
        @dragstart="drag.onDragStart($event, ui)"
        @dragend="drag.onDragEnd"
        @dragover="drag.onDragOver($event, ui)"
        @dragleave="drag.onDragLeave"
        @drop="drag.onDrop($event, ui, axis)"
      />
    </TransitionGroup>
  </div>
</template>

<style scoped>
/* Pages glide to their new place: on text-heavy thumbnails an instant swap is
 * easy to miss. The dragged one stays put so it doesn't chase the pointer. */
.page-reorder-move {
  transition: transform 0.25s var(--ease-out-soft);
}
.page-reorder-move.dragging {
  transition: none;
}
</style>
