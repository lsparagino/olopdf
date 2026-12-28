<script setup lang="ts">
import { ArrowLeftRight, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Info, Maximize, Minus, Plus } from '@lucide/vue'
import { computed, markRaw, nextTick, onBeforeUnmount, onMounted, reactive, ref, shallowRef, watch } from 'vue'
import CompareChangeList, { type ChangeEntry } from '@/components/features/compare/CompareChangeList.vue'
import ComparePane, { type ComparePage } from '@/components/features/compare/ComparePane.vue'
import ScreenHeader from '@/components/layout/ScreenHeader.vue'
import UiButton from '@/components/ui/UiButton.vue'
import UiSegmented, { type SegmentedOption } from '@/components/ui/UiSegmented.vue'
import { diffPageText, diffPageVisual, unionBox, type HunkGroup, type PageDiff } from '@/composables/useCompareDiff'
import { hideLoading, showLoading } from '@/composables/useLoading'
import { openPdfjsDocument, releasePdfjsDocument } from '@/composables/usePdfEngine'
import { toast } from '@/composables/useToast'
import { PDF_CONFIG, usePdfStore } from '@/stores/pdf'
import { ipcInvoke, nodePath, readFileAsArrayBuffer } from '@/utils/electron'
import { describeError } from '@/utils/errors'

defineOptions({ name: 'CompareScreen' })

type Side = 'left' | 'right'
type Mode = 'text' | 'visual'

interface OpenDialogResult {
  canceled: boolean
  filePaths: string[]
}
interface Ribbon {
  id: number
  kind: string
  path: string
}

const MODES: SegmentedOption<Mode>[] = [
  { value: 'text', label: 'Text', title: 'Compare the words, whatever they look like' },
  { value: 'visual', label: 'Appearance', title: 'Compare how the pages look, including images and layout' },
]
// Matches the padding around the page in ComparePane, both sides together.
const PANE_PADDING = 32
const MIN_RIBBON_PX = 6

const pdf = usePdfStore()
const c = pdf.compare

const bodyEl = ref<HTMLElement | null>(null)
const leftPane = ref<InstanceType<typeof ComparePane> | null>(null)
const rightPane = ref<InstanceType<typeof ComparePane> | null>(null)
const pages = shallowRef<Record<Side, ComparePage | null>>({ left: null, right: null })
const paneSize = reactive({ left: { w: 0, h: 0 }, right: { w: 0, h: 0 } })
const hoveredId = ref<number | null>(null)
const selected = shallowRef<ChangeEntry | null>(null)
const ribbons = shallowRef<Ribbon[]>([])

const bothLoaded = computed(() => c.left !== null && c.right !== null)
const compared = computed(() => c.diffs.length > 0)
const totalPages = computed(() => Math.max(c.left?.numPages ?? 0, c.right?.numPages ?? 0))
const groups = computed<HunkGroup[]>(() => c.diffs[c.currentPage]?.groups ?? [])
const selectedId = computed(() => (selected.value?.page === c.currentPage ? selected.value.groupId : null))
const mode = computed<Mode>({
  get: () => (c.textOnly ? 'text' : 'visual'),
  set: (value) => {
    c.textOnly = value === 'text'
    if (compared.value) void runCompare()
  },
})

const entries = computed<ChangeEntry[]>(() =>
  c.diffs.flatMap((d, page) =>
    d.groups.map((g) => ({
      page,
      groupId: g.id,
      kind: g.kind,
      leftText: g.leftText,
      rightText: g.rightText,
      wholePage: page >= (c.left?.numPages ?? 0) || page >= (c.right?.numPages ?? 0),
    })),
  ),
)
// Comparing two scans by their text finds nothing to compare, which is not the
// same as finding no differences.
const nothingToRead = computed(() => c.textOnly && compared.value && c.diffs.every((d) => !d.hasText))

function fitScale(side: Side): number {
  const page = pages.value[side] ?? pages.value[side === 'left' ? 'right' : 'left']
  const size = paneSize[side]
  if (!page || size.w <= 0) return 1
  const base = page.getViewport({ scale: 1 })
  return Math.max(PDF_CONFIG.ZOOM_MIN, Math.min((size.w - PANE_PADDING) / base.width, (size.h - PANE_PADDING) / base.height))
}
const leftScale = computed(() => (c.fitMode ? fitScale('left') : c.zoom))
const rightScale = computed(() => (c.fitMode ? fitScale('right') : c.zoom))

// ---- Files -----------------------------------------------------------------

async function loadFile(side: Side, filePath: string): Promise<void> {
  const name = nodePath().basename(filePath)
  try {
    showLoading(`Opening ${name}…`)
    const doc = await openPdfjsDocument(await readFileAsArrayBuffer(filePath))
    const previous = c[side]?.doc
    // markRaw: pdf.js doc uses private class fields; Pinia's reactive Proxy breaks them.
    c[side] = markRaw({ name, doc, numPages: doc.numPages })
    clearResults()
    c.currentPage = Math.min(c.currentPage, totalPages.value - 1)
    await loadPages()
    if (previous) releasePdfjsDocument(previous)
  } catch (err) {
    console.error(err)
    toast(`Couldn't open ${name}: ${describeError(err)}`, 'error', { sticky: true })
  } finally {
    hideLoading()
  }
}

async function pickFile(side: Side): Promise<void> {
  const r = await ipcInvoke<OpenDialogResult>('dialog:open', {
    properties: ['openFile'],
    filters: [{ name: 'PDF', extensions: ['pdf'] }],
  })
  if (!r.canceled && r.filePaths.length > 0) await loadFile(side, r.filePaths[0])
}

function clearResults(): void {
  c.diffs = []
  selected.value = null
  hoveredId.value = null
}

async function onSwap(): Promise<void> {
  const again = compared.value
  ;[c.left, c.right] = [c.right, c.left]
  clearResults()
  await loadPages()
  if (again) await runCompare()
}

// Reading a page is asynchronous; when the user flips on, only the pages of the
// latest position may land.
let pageRun = 0
async function loadPages(): Promise<void> {
  const run = ++pageRun
  const idx = c.currentPage
  async function read(side: Side): Promise<ComparePage | null> {
    const file = c[side]
    return file && idx < file.numPages ? markRaw((await file.doc.getPage(idx + 1)) as ComparePage) : null
  }
  const [left, right] = await Promise.all([read('left'), read('right')])
  if (run === pageRun) pages.value = { left, right }
}

// ---- Comparing -------------------------------------------------------------

async function runCompare(): Promise<void> {
  const { left, right } = c
  if (!left || !right) return
  const total = totalPages.value
  try {
    const diffs: PageDiff[] = []
    for (let i = 0; i < total; i++) {
      showLoading(`Comparing page ${i + 1} of ${total}…`)
      // Lets the count on screen catch up between pages.
      if (i % 3 === 0) await new Promise((resolve) => setTimeout(resolve))
      const lp = i < left.numPages ? await left.doc.getPage(i + 1) : null
      const rp = i < right.numPages ? await right.doc.getPage(i + 1) : null
      const diff = c.textOnly ? diffPageText : diffPageVisual
      diffs.push(await diff(lp as Parameters<typeof diff>[0], rp as Parameters<typeof diff>[1]))
    }
    clearResults()
    c.diffs = diffs.map((d) => markRaw(d))
    if (entries.value.length > 0) await selectEntry(entries.value[0])
    else if (!nothingToRead.value) toast('No differences found', 'success')
  } catch (err) {
    console.error(err)
    toast(`Couldn't compare the files: ${describeError(err)}`, 'error', { sticky: true })
  } finally {
    hideLoading()
  }
}

// ---- Moving around ---------------------------------------------------------

async function gotoPage(idx: number): Promise<void> {
  if (idx < 0 || idx >= totalPages.value || idx === c.currentPage) return
  c.currentPage = idx
  hoveredId.value = null
  await loadPages()
  await nextTick()
  leftPane.value?.wrapEl?.scrollTo({ top: 0 })
  rightPane.value?.wrapEl?.scrollTo({ top: 0 })
}

async function selectEntry(entry: ChangeEntry): Promise<void> {
  selected.value = entry
  await gotoPage(entry.page)
  await nextTick()
  const group = groups.value.find((g) => g.id === entry.groupId)
  if (!group) return
  const side: Side = group.leftBoxes.length > 0 ? 'left' : 'right'
  const pane = side === 'left' ? leftPane.value : rightPane.value
  if (!pane?.wrapEl || !pane.stageEl) return
  const target = unionBox(side === 'left' ? group.leftBoxes : group.rightBoxes)
  const scale = side === 'left' ? leftScale.value : rightScale.value
  const y = pane.stageEl.offsetTop + (target.y + target.h / 2) * scale
  pane.wrapEl.scrollTo({ top: Math.max(0, y - pane.wrapEl.clientHeight * 0.35), behavior: 'smooth' })
}

function onSelectGroup(groupId: number): void {
  const entry = entries.value.find((e) => e.page === c.currentPage && e.groupId === groupId)
  if (entry) void selectEntry(entry)
}

// From the selected change, or from the page on screen if the user has paged away.
function stepChange(delta: 1 | -1): void {
  const list = entries.value
  if (list.length === 0) return
  const at = list.findIndex((e) => e.page === selected.value?.page && e.groupId === selected.value.groupId)
  let next: number
  if (at >= 0 && list[at].page === c.currentPage) next = at + delta
  else if (delta === 1) next = list.findIndex((e) => e.page >= c.currentPage)
  else next = list.filter((e) => e.page <= c.currentPage).length - 1
  if (next < 0) next = delta === 1 ? 0 : list.length - 1
  void selectEntry(list[next % list.length])
}

function stepZoom(dir: 1 | -1): void {
  // From what's on screen: in fit mode the stored zoom has nothing to do with it.
  const shown = c.fitMode ? Math.min(leftScale.value, rightScale.value) : c.zoom
  c.fitMode = false
  c.zoom = Math.max(PDF_CONFIG.ZOOM_MIN, Math.min(PDF_CONFIG.ZOOM_MAX, shown + dir * PDF_CONFIG.ZOOM_STEP))
}

// ---- Ribbons between the panes ---------------------------------------------

let ribbonFrame: number | null = null
function scheduleRibbons(): void {
  if (ribbonFrame !== null) return
  ribbonFrame = requestAnimationFrame(() => {
    ribbonFrame = null
    ribbons.value = layoutRibbons()
  })
}

function layoutRibbons(): Ribbon[] {
  const body = bodyEl.value?.getBoundingClientRect()
  const l = { pane: leftPane.value, scale: leftScale.value }
  const r = { pane: rightPane.value, scale: rightScale.value }
  if (!body || !l.pane?.wrapEl || !l.pane.stageEl || !r.pane?.wrapEl || !r.pane.stageEl) return []
  if (!pages.value.left || !pages.value.right) return []
  const lWrap = l.pane.wrapEl.getBoundingClientRect()
  const rWrap = r.pane.wrapEl.getBoundingClientRect()
  const lTop = l.pane.stageEl.getBoundingClientRect().top - body.top
  const rTop = r.pane.stageEl.getBoundingClientRect().top - body.top
  const top = lWrap.top - body.top
  const bottom = lWrap.bottom - body.top
  const x0 = lWrap.right - body.left
  const x1 = rWrap.left - body.left
  const mx = (x0 + x1) / 2

  // Where a change sits on one side; a change that isn't there tapers to a point
  // at the place it would have been.
  function span(boxes: HunkGroup['leftBoxes'], anchorY: number | undefined, origin: number, scale: number) {
    if (boxes.length > 0) {
      const u = unionBox(boxes)
      const from = origin + u.y * scale
      return { from, to: Math.max(from + MIN_RIBBON_PX, from + u.h * scale) }
    }
    if (anchorY === undefined) return null
    return { from: origin + anchorY * scale, to: origin + anchorY * scale }
  }
  const clampY = (y: number) => Math.max(top, Math.min(bottom, y)).toFixed(1)

  const out: Ribbon[] = []
  for (const g of groups.value) {
    const a = span(g.leftBoxes, g.leftAnchorY, lTop, l.scale)
    const b = span(g.rightBoxes, g.rightAnchorY, rTop, r.scale)
    if (!a || !b) continue
    if ((a.to < top || a.from > bottom) && (b.to < top || b.from > bottom)) continue
    out.push({
      id: g.id,
      kind: g.kind,
      path:
        `M${x0},${clampY(a.from)} C${mx},${clampY(a.from)} ${mx},${clampY(b.from)} ${x1},${clampY(b.from)} ` +
        `L${x1},${clampY(b.to)} C${mx},${clampY(b.to)} ${mx},${clampY(a.to)} ${x0},${clampY(a.to)} Z`,
    })
  }
  return out
}

// Scrolling one side carries the other along by the same share of its length.
let following: Side | null = null
function onPaneScroll(side: Side): void {
  scheduleRibbons()
  if (following === side) {
    following = null
    return
  }
  const from = (side === 'left' ? leftPane : rightPane).value?.wrapEl
  const to = (side === 'left' ? rightPane : leftPane).value?.wrapEl
  if (!from || !to) return
  const share = (at: number, size: number, view: number) => (size > view ? at / (size - view) : 0)
  const y = share(from.scrollTop, from.scrollHeight, from.clientHeight) * (to.scrollHeight - to.clientHeight)
  const x = share(from.scrollLeft, from.scrollWidth, from.clientWidth) * (to.scrollWidth - to.clientWidth)
  if (Math.abs(to.scrollTop - y) < 1 && Math.abs(to.scrollLeft - x) < 1) return
  following = side === 'left' ? 'right' : 'left'
  to.scrollTop = y
  to.scrollLeft = x
}

function onPaneResize(side: Side, w: number, h: number): void {
  paneSize[side] = { w, h }
  scheduleRibbons()
}

// ---- Keyboard and Ctrl+wheel -----------------------------------------------

function onKeyDown(e: KeyboardEvent): void {
  if (e.ctrlKey || e.metaKey || e.altKey || document.querySelector('dialog[open]')) return
  if ((e.target as HTMLElement).tagName === 'INPUT') return
  if (e.key === 'ArrowLeft' || e.key === 'PageUp') void gotoPage(c.currentPage - 1)
  else if (e.key === 'ArrowRight' || e.key === 'PageDown') void gotoPage(c.currentPage + 1)
  else return
  e.preventDefault()
}
function onZoomKey(e: Event): void {
  const detail = (e as CustomEvent<'in' | 'out' | 'fit'>).detail
  if (detail === 'fit') c.fitMode = true
  else stepZoom(detail === 'in' ? 1 : -1)
}
function onWheelZoom(e: Event): void {
  stepZoom((e as CustomEvent<{ direction: 1 | -1 }>).detail.direction)
}

watch([groups, leftScale, rightScale, pages], scheduleRibbons, { flush: 'post' })

onMounted(() => {
  window.addEventListener('keydown', onKeyDown)
  window.addEventListener('pdf:zoom-key', onZoomKey)
  window.addEventListener('pdf:wheel-zoom', onWheelZoom)
  void loadPages()
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeyDown)
  window.removeEventListener('pdf:zoom-key', onZoomKey)
  window.removeEventListener('pdf:wheel-zoom', onWheelZoom)
  if (ribbonFrame !== null) cancelAnimationFrame(ribbonFrame)
  pageRun++
})
</script>

<template>
  <section class="flex h-full flex-col">
    <ScreenHeader title="Compare two PDFs">
      <UiButton variant="ghost" :disabled="!bothLoaded" title="Swap original and revised" @click="onSwap">
        <ArrowLeftRight :size="16" aria-hidden="true" />
        Swap
      </UiButton>
      <UiSegmented v-model="mode" :options="MODES" label="What to compare" />
      <UiButton :variant="compared ? 'default' : 'primary'" :disabled="!bothLoaded" @click="runCompare">Compare</UiButton>
    </ScreenHeader>

    <div v-if="nothingToRead" class="flex items-center gap-2 border-b border-line bg-warn-soft px-4 py-2 text-sm text-warn-ink" role="status">
      <Info :size="16" class="shrink-0" aria-hidden="true" />
      <span class="flex-1">These PDFs contain no text to compare, probably because they are scans.</span>
      <UiButton size="sm" @click="mode = 'visual'">Compare appearance</UiButton>
    </div>

    <div class="flex min-h-0 flex-1">
      <CompareChangeList
        v-if="entries.length > 0"
        :entries="entries"
        :current-page="c.currentPage"
        :selected="selected"
        :hovered-id="hoveredId"
        @select="selectEntry"
        @hover="hoveredId = $event"
      />
      <div ref="bodyEl" class="relative grid min-h-0 min-w-0 flex-1 bg-canvas" :class="compared ? 'grid-cols-[1fr_28px_1fr]' : 'grid-cols-[1fr_1px_1fr]'">
        <ComparePane
          ref="leftPane"
          side="left"
          role="Original"
          :file-name="c.left?.name ?? null"
          :page="pages.left"
          :other-page="pages.right"
          :scale="leftScale"
          :groups="groups"
          :active-id="hoveredId"
          :selected-id="selectedId"
          @pick="pickFile('left')"
          @drop-file="loadFile('left', $event)"
          @hover="hoveredId = $event"
          @select="onSelectGroup"
          @scroll="onPaneScroll('left')"
          @resize="(w, h) => onPaneResize('left', w, h)"
          @painted="scheduleRibbons"
        />
        <div class="border-x border-line bg-panel" aria-hidden="true" />
        <ComparePane
          ref="rightPane"
          side="right"
          role="Revised"
          :file-name="c.right?.name ?? null"
          :page="pages.right"
          :other-page="pages.left"
          :scale="rightScale"
          :groups="groups"
          :active-id="hoveredId"
          :selected-id="selectedId"
          @pick="pickFile('right')"
          @drop-file="loadFile('right', $event)"
          @hover="hoveredId = $event"
          @select="onSelectGroup"
          @scroll="onPaneScroll('right')"
          @resize="(w, h) => onPaneResize('right', w, h)"
          @painted="scheduleRibbons"
        />
        <svg v-if="compared" class="pointer-events-none absolute inset-0 h-full w-full" aria-hidden="true">
          <path
            v-for="r in ribbons"
            :key="r.id"
            :d="r.path"
            class="ribbon"
            :class="[r.kind, { active: r.id === hoveredId || r.id === selectedId }]"
            @mouseenter="hoveredId = r.id"
            @mouseleave="hoveredId = null"
            @click="onSelectGroup(r.id)"
          />
        </svg>
      </div>
    </div>

    <footer v-if="totalPages > 0" class="flex h-10 shrink-0 items-center gap-1 border-t border-line bg-panel px-2 text-sm text-fg-dim tabular-nums">
      <div class="flex flex-1 items-center gap-1">
        <template v-if="entries.length > 0">
          <UiButton variant="ghost" size="sm" @click="stepChange(-1)">
            <ChevronUp :size="16" aria-hidden="true" />
            Previous change
          </UiButton>
          <UiButton variant="ghost" size="sm" @click="stepChange(1)">
            <ChevronDown :size="16" aria-hidden="true" />
            Next change
          </UiButton>
        </template>
      </div>
      <UiButton variant="ghost" size="sm" icon title="Previous page" :disabled="c.currentPage <= 0" @click="gotoPage(c.currentPage - 1)">
        <ChevronLeft :size="16" aria-hidden="true" />
      </UiButton>
      <span class="px-1">Page {{ c.currentPage + 1 }} of {{ totalPages }}</span>
      <UiButton variant="ghost" size="sm" icon title="Next page" :disabled="c.currentPage >= totalPages - 1" @click="gotoPage(c.currentPage + 1)">
        <ChevronRight :size="16" aria-hidden="true" />
      </UiButton>
      <div class="flex flex-1 items-center justify-end gap-1">
        <UiButton variant="ghost" size="sm" icon title="Zoom out (Ctrl+-)" @click="stepZoom(-1)">
          <Minus :size="16" aria-hidden="true" />
        </UiButton>
        <span class="w-11 text-center">{{ Math.round(leftScale * 100) }}%</span>
        <UiButton variant="ghost" size="sm" icon title="Zoom in (Ctrl++)" @click="stepZoom(1)">
          <Plus :size="16" aria-hidden="true" />
        </UiButton>
        <UiButton variant="ghost" size="sm" icon title="Fit the whole page (Ctrl+0)" :pressed="c.fitMode" @click="c.fitMode = !c.fitMode">
          <Maximize :size="16" aria-hidden="true" />
        </UiButton>
      </div>
    </footer>
  </section>
</template>

<style scoped>
.ribbon {
  pointer-events: auto;
  fill: var(--color-diff-changed);
  opacity: 0.45;
  transition: opacity 0.15s var(--ease-out-soft);
}
.ribbon.added {
  fill: var(--color-diff-added);
}
.ribbon.removed {
  fill: var(--color-diff-removed);
}
.ribbon.active {
  opacity: 0.9;
}
</style>
