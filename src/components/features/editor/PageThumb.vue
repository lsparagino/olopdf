<script setup lang="ts">
import { Trash2 } from '@lucide/vue'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { pageSize } from '@/composables/usePageMetrics'
import { paintThumb, releaseThumb } from '@/composables/useThumbnails'
import { usePdfStore } from '@/stores/pdf'

const props = defineProps<{
  uiIdx: number
  origIdx: number
  active: boolean
  targetWidth: number
  variant: 'sidebar' | 'grid'
}>()

const emit = defineEmits<{ open: []; delete: []; move: [delta: 1 | -1] }>()

// Starts painting a little before the thumbnail scrolls into view.
const PRELOAD_MARGIN = '400px 0px'

const pdf = usePdfStore()
const canvasEl = ref<HTMLCanvasElement | null>(null)
const nearView = ref(false)
let observer: IntersectionObserver | null = null

const rotation = computed(() => pdf.rotationFor(props.origIdx))
const size = computed(() => pageSize(props.origIdx, rotation.value))
const landscape = computed(() => size.value.width > size.value.height)

onMounted(() => {
  if (!canvasEl.value) return
  observer = new IntersectionObserver(([entry]) => (nearView.value = entry.isIntersecting), {
    root: canvasEl.value.closest('[data-thumb-scroller]'),
    rootMargin: PRELOAD_MARGIN,
  })
  observer.observe(canvasEl.value)
})
onBeforeUnmount(() => observer?.disconnect())

watch([nearView, rotation], () => {
  const canvas = canvasEl.value
  if (!canvas) return
  if (nearView.value) paintThumb(canvas, props.origIdx, rotation.value, props.targetWidth)
  else releaseThumb(canvas)
})

function onKeyDown(e: KeyboardEvent) {
  const back = props.variant === 'grid' ? 'ArrowLeft' : 'ArrowUp'
  const forward = props.variant === 'grid' ? 'ArrowRight' : 'ArrowDown'
  if (e.key === 'Delete') emit('delete')
  else if (e.altKey && e.key === back) emit('move', -1)
  else if (e.altKey && e.key === forward) emit('move', 1)
  else return
  e.preventDefault()
  e.stopPropagation()
}
</script>

<template>
  <div
    class="page-thumb group relative flex shrink-0 flex-col items-center gap-1 rounded-control p-1.5"
    :class="[active ? 'bg-accent-soft' : 'hover:bg-hover', variant === 'grid' ? 'in-grid' : 'in-sidebar']"
    :data-ui-idx="uiIdx"
    draggable="true"
  >
    <button
      type="button"
      class="flex w-full items-center justify-center rounded-[2px]"
      :class="{ 'relative aspect-square': variant === 'grid' }"
      :aria-label="`Page ${uiIdx + 1}`"
      :aria-current="active ? 'page' : undefined"
      :aria-keyshortcuts="variant === 'grid' ? 'Alt+ArrowLeft Alt+ArrowRight Delete' : 'Alt+ArrowUp Alt+ArrowDown Delete'"
      @click="variant === 'sidebar' && emit('open')"
      @dblclick="variant === 'grid' && emit('open')"
      @keydown="onKeyDown"
      @keydown.enter.prevent="emit('open')"
    >
      <canvas
        ref="canvasEl"
        class="block bg-paper shadow-page"
        :class="variant === 'sidebar' ? 'h-auto w-full' : landscape ? 'absolute inset-0 m-auto w-full' : 'absolute inset-0 m-auto h-full'"
        :style="{ aspectRatio: `${size.width} / ${size.height}` }"
      />
    </button>
    <span class="text-xs tabular-nums" :class="active ? 'font-semibold text-accent-ink' : 'text-fg-dim'">
      {{ uiIdx + 1 }}
    </span>
    <button
      type="button"
      class="absolute top-2.5 right-2.5 grid size-7 place-items-center rounded-control bg-surface text-fg-dim opacity-0 shadow-page transition-opacity duration-150 group-hover:opacity-100 hover:bg-danger hover:text-on-danger focus-visible:opacity-100"
      :title="`Delete page ${uiIdx + 1}`"
      :aria-label="`Delete page ${uiIdx + 1}`"
      @click.stop="emit('delete')"
    >
      <Trash2 :size="14" aria-hidden="true" />
    </button>
  </div>
</template>

<style scoped>
.page-thumb.dragging {
  opacity: 0.4;
}
/* The insertion line sits in the gap the page would drop into. */
.page-thumb.drop-before::before,
.page-thumb.drop-after::before {
  content: '';
  position: absolute;
  border-radius: 2px;
  background: var(--color-accent);
}
.in-sidebar.drop-before::before,
.in-sidebar.drop-after::before {
  inset-inline: 0;
  height: 3px;
}
.in-sidebar.drop-before::before {
  top: -3px;
}
.in-sidebar.drop-after::before {
  bottom: -3px;
}
.in-grid.drop-before::before,
.in-grid.drop-after::before {
  inset-block: 0;
  width: 3px;
}
.in-grid.drop-before::before {
  left: -8px;
}
.in-grid.drop-after::before {
  right: -8px;
}
</style>
