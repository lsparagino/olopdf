<script setup lang="ts">
// One side of the comparison: a page, the marks on it, and the drop target that
// loads or replaces the file.
import { FileText } from '@lucide/vue'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import UiButton from '@/components/ui/UiButton.vue'
import UiEmptyState from '@/components/ui/UiEmptyState.vue'
import { TEXT_BOX_STRETCH, type DiffKind, type HunkGroup } from '@/composables/useCompareDiff'
import { useFileDrop } from '@/composables/useFileDrop'
import { keepPdfFiles } from '@/composables/useMerge'

export interface ComparePage {
  getViewport(opts: { scale: number }): { width: number; height: number }
  render(opts: { canvasContext: CanvasRenderingContext2D; viewport: unknown }): {
    promise: Promise<void>
    cancel(): void
  }
}

const props = defineProps<{
  side: 'left' | 'right'
  // "Original" or "Revised"
  role: string
  fileName: string | null
  page: ComparePage | null
  // The page to stand in for when this side has none at this position.
  otherPage: ComparePage | null
  scale: number
  groups: HunkGroup[]
  activeId: number | null
  selectedId: number | null
}>()

const emit = defineEmits<{
  pick: []
  dropFile: [path: string]
  hover: [groupId: number | null]
  select: [groupId: number]
  scroll: []
  resize: [width: number, height: number]
  painted: []
}>()

interface Mark {
  key: string
  groupId: number
  kind: DiffKind
  isLine: boolean
  style: Record<string, string>
}

const MIN_MARK_PX = 2

const wrapEl = ref<HTMLDivElement | null>(null)
const stageEl = ref<HTMLDivElement | null>(null)
const canvasEl = ref<HTMLCanvasElement | null>(null)
let task: { cancel(): void } | null = null
let paintRun = 0
let observer: ResizeObserver | null = null

const { isOver, dropHandlers } = useFileDrop((files) => {
  const [file] = keepPdfFiles(files)
  if (file) emit('dropFile', file.path)
})

const box = computed(() => {
  const source = props.page ?? props.otherPage
  if (!source) return null
  const { width, height } = source.getViewport({ scale: props.scale })
  return { width, height }
})

const marks = computed<Mark[]>(() => {
  if (!props.page) return []
  const out: Mark[] = []
  for (const g of props.groups) {
    const own = props.side === 'left' ? g.leftBoxes : g.rightBoxes
    const other = props.side === 'left' ? g.rightBoxes : g.leftBoxes
    const anchorY = props.side === 'left' ? g.leftAnchorY : g.rightAnchorY
    own.forEach((b, i) => {
      const height = b.h * (b.text === undefined ? 1 : TEXT_BOX_STRETCH)
      out.push({
        key: `${g.id}:${i}`,
        groupId: g.id,
        kind: b.kind,
        isLine: false,
        style: {
          left: `${b.x * props.scale}px`,
          top: `${b.y * props.scale}px`,
          width: `${Math.max(MIN_MARK_PX, b.w * props.scale)}px`,
          height: `${Math.max(MIN_MARK_PX, height * props.scale)}px`,
        },
      })
    })
    // The change exists only on the other side: a line shows where it would go.
    if (own.length === 0 && other.length > 0 && anchorY !== undefined) {
      out.push({ key: `${g.id}:line`, groupId: g.id, kind: g.kind, isLine: true, style: { top: `${anchorY * props.scale}px` } })
    }
  }
  return out
})

// Paging quickly starts a render while the last one is still drawing. pdf.js
// refuses two on one canvas, so the old one is cancelled and each gets a new
// drawing buffer; only the latest is allowed to finish.
async function paint(): Promise<void> {
  const run = ++paintRun
  task?.cancel()
  task = null
  const canvas = canvasEl.value
  if (!canvas || !props.page) return
  const dpr = window.devicePixelRatio || 1
  const viewport = props.page.getViewport({ scale: props.scale })
  const buffer = document.createElement('canvas')
  buffer.width = Math.max(1, Math.floor(viewport.width * dpr))
  buffer.height = Math.max(1, Math.floor(viewport.height * dpr))
  const ctx = buffer.getContext('2d')
  if (!ctx) return
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  const current = props.page.render({ canvasContext: ctx, viewport })
  task = current
  try {
    await current.promise
  } catch {
    return
  }
  if (run !== paintRun) return
  canvas.width = buffer.width
  canvas.height = buffer.height
  canvas.getContext('2d')?.drawImage(buffer, 0, 0)
}

watch(
  [() => props.page, () => props.scale, canvasEl],
  () => {
    void paint()
    emit('painted')
  },
  { flush: 'post' },
)

onMounted(() => {
  if (!wrapEl.value) return
  observer = new ResizeObserver(([entry]) => emit('resize', entry.contentRect.width, entry.contentRect.height))
  observer.observe(wrapEl.value)
})
onBeforeUnmount(() => {
  observer?.disconnect()
  paintRun++
  task?.cancel()
})

function groupIdOf(e: Event): number | null {
  const id = (e.target as Element).closest<HTMLElement>('[data-group-id]')?.dataset.groupId
  return id === undefined ? null : Number(id)
}
function onClick(e: MouseEvent) {
  const id = groupIdOf(e)
  if (id !== null) emit('select', id)
}

defineExpose({ wrapEl, stageEl })
</script>

<template>
  <section class="relative flex min-h-0 min-w-0 flex-col" :aria-label="role" v-on="dropHandlers">
    <header class="flex h-10 shrink-0 items-center gap-2 border-b border-line bg-panel px-3 text-sm">
      <span class="shrink-0 text-fg-mute">{{ role }}</span>
      <span v-if="fileName" class="min-w-0 truncate font-medium" :title="fileName">{{ fileName }}</span>
      <UiButton v-if="fileName" size="sm" variant="ghost" class="ml-auto" @click="emit('pick')">Replace…</UiButton>
    </header>

    <div ref="wrapEl" class="relative min-h-0 flex-1 overflow-auto [scrollbar-gutter:stable]" @scroll.passive="emit('scroll')">
      <div v-if="!fileName" class="grid h-full place-items-center p-6">
        <UiEmptyState :icon="FileText" :title="side === 'left' ? 'Choose the original PDF' : 'Choose the revised PDF'" hint="Drop it here or pick it.">
          <UiButton @click="emit('pick')">Choose a PDF</UiButton>
        </UiEmptyState>
      </div>
      <div v-else-if="box" class="grid min-h-full w-max min-w-full p-4 [place-content:safe_center]">
        <div
          ref="stageEl"
          class="relative overflow-hidden"
          :class="page ? 'bg-paper shadow-page' : 'grid place-items-center border border-dashed border-line-strong'"
          :style="{ width: `${box.width}px`, height: `${box.height}px` }"
          @mouseover="emit('hover', groupIdOf($event))"
          @mouseleave="emit('hover', null)"
          @click="onClick"
        >
          <canvas v-if="page" ref="canvasEl" class="block h-full w-full" />
          <p v-else class="text-sm text-fg-mute">This version has no such page</p>
          <span
            v-for="m in marks"
            :key="m.key"
            class="mark"
            :class="[m.kind, { line: m.isLine, active: m.groupId === activeId, selected: m.groupId === selectedId }]"
            :data-group-id="m.groupId"
            :style="m.style"
          />
        </div>
      </div>
    </div>

    <div
      v-if="isOver"
      class="pointer-events-none absolute inset-3 grid place-items-center rounded-card border-2 border-dashed border-accent bg-accent-soft"
    >
      <p class="text-lg font-semibold text-accent-ink">Drop to use as the {{ role.toLowerCase() }}</p>
    </div>
  </section>
</template>

<style scoped>
/* Marks sit exactly on the page's text, positioned in page pixels. They tint like
 * a highlighter: multiplied, so the words underneath stay fully readable. */
.mark {
  --mark: var(--color-diff-changed);
  position: absolute;
  border-radius: 2px;
  background: color-mix(in srgb, var(--mark) 24%, transparent);
  mix-blend-mode: multiply;
  transition: background-color 0.15s var(--ease-out-soft);
}
.mark.added {
  --mark: var(--color-diff-added);
}
.mark.removed {
  --mark: var(--color-diff-removed);
}
.mark.active,
.mark.selected {
  background: color-mix(in srgb, var(--mark) 42%, transparent);
}
.mark.selected {
  box-shadow: 0 0 0 1.5px var(--mark);
}
.mark.line {
  inset-inline: 0;
  height: 2px;
  background: var(--mark);
  opacity: 0.6;
}
.mark.line.active,
.mark.line.selected {
  opacity: 1;
}
</style>
