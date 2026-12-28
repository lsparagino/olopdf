<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { onBeforeRouteLeave, useRouter } from 'vue-router'
import BookmarkModal from '@/components/features/editor/BookmarkModal.vue'
import EditorPageList from '@/components/features/editor/EditorPageList.vue'
import EditorSidePanel from '@/components/features/editor/EditorSidePanel.vue'
import EditorStatusBar from '@/components/features/editor/EditorStatusBar.vue'
import EditorTextBar from '@/components/features/editor/EditorTextBar.vue'
import EditorToolbar from '@/components/features/editor/EditorToolbar.vue'
import PdfPageView from '@/components/features/editor/PdfPageView.vue'
import SearchBar from '@/components/features/editor/SearchBar.vue'
import SelectionToolbar from '@/components/features/editor/SelectionToolbar.vue'
import { captureCanvasSelection } from '@/composables/useBookmarks'
import { redoEdit, undoEdit } from '@/composables/useEditHistory'
import { useEditorRefs } from '@/composables/useEditorRefs'
import { useFileDrop } from '@/composables/useFileDrop'
import { keepPdfFiles } from '@/composables/useMerge'
import { openPdfFromPath, pickAndOpenPdf } from '@/composables/useOpenPdf'
import { gotoPage } from '@/composables/usePageActions'
import { measureAllPages, measurePage } from '@/composables/usePageMetrics'
import { savePdf } from '@/composables/useSavePdf'
import {
  cancelTextPlacement,
  commitEditor,
  drawTextOverlays,
  isEditorActive,
  placePendingTextAt,
} from '@/composables/useTextOverlay'
import { applyHighlights, closeSearch, openSearch, useTextSearch } from '@/composables/useTextSearch'
import { confirmLeavingDocument } from '@/composables/useUnsavedChanges'
import {
  currentRowFromScroll,
  firstPageOfRow,
  fitScale,
  isScrollSyncSuppressed,
  refreshRenderRange,
  rowGeoms,
  rowIndexForPage,
  scrollToPage,
  setContainerSize,
  setFitAnchor,
  useViewerScroll,
  viewerRows,
} from '@/composables/useViewerScroll'
import { useZoomPan } from '@/composables/useZoomPan'
import { PDF_CONFIG, usePdfStore, type ViewMode } from '@/stores/pdf'

const PANEL_OPEN_KEY = 'olopdf:side-panel-open'
const ARROW_SCROLL_PX = 60

const router = useRouter()
const pdf = usePdfStore()
const refs = useEditorRefs()
const search = useTextSearch()
const zoom = useZoomPan()

// Rows of the continuous flow — one page per row in single view, one spread in
// double view — and the running top/height of each, which is what makes
// "scroll to page N" a plain arithmetic offset.
const rows = viewerRows()
const geoms = rowGeoms()
const { renderRange } = useViewerScroll()

const showBookmarkModal = ref(false)
const panelTab = ref<'bookmarks' | 'texts'>('bookmarks')
// Until the user decides, the panel shows only when it has something to show.
const panelOpen = ref(
  localStorage.getItem(PANEL_OPEN_KEY) === null
    ? pdf.bookmarks.length > 0
    : localStorage.getItem(PANEL_OPEN_KEY) === '1',
)

const { isOver: fileOver, dropHandlers } = useFileDrop((files) => {
  const [file] = keepPdfFiles(files)
  if (file) void openPdfFromPath(file.path)
})

function shouldRenderRow(rowIdx: number): boolean {
  return rowIdx >= renderRange.value.start && rowIdx <= renderRange.value.end
}

function onPanelToggle(isOpen: boolean) {
  panelOpen.value = isOpen
  localStorage.setItem(PANEL_OPEN_KEY, isOpen ? '1' : '0')
}

// One rAF per scroll burst: recompute which rows deserve a canvas, then let the
// page readout follow the flow. The programmatic-scroll guard stops a smooth
// "go to page 40" from re-deriving currentPage off every page it flies past.
let scrollRaf: number | null = null
function onScroll() {
  if (scrollRaf !== null) return
  scrollRaf = requestAnimationFrame(() => {
    scrollRaf = null
    refreshRenderRange()
    if (isScrollSyncSuppressed()) return
    const first = firstPageOfRow(currentRowFromScroll())
    if (first !== pdf.currentPage) pdf.setCurrentPage(first)
  })
}

function onMouseDown(e: MouseEvent) {
  if (e.button !== 0) return
  if (pdf.pendingTextPlacement) {
    e.preventDefault()
    placePendingTextAt(e.clientX, e.clientY)
    return
  }
  // The page area isn't focusable, so pressing it wouldn't take focus away from
  // the formatting bar and the text would stay open.
  if (isEditorActive()) {
    commitEditor()
    return
  }
  // Select mode: never start panning — the browser handles text selection on spans,
  // and clicks outside text are inert. Pan mode: always pan (when scrollable).
  if (pdf.interactionMode === 'select') return
  zoom.startPan(e)
}

function onAddBookmark() {
  pdf.capturedSelection = captureCanvasSelection()
  showBookmarkModal.value = true
}

function onBookmarkAdded() {
  panelTab.value = 'bookmarks'
  panelOpen.value = true
}

function onUndo() {
  commitEditor()
  undoEdit()
}
function onRedo() {
  commitEditor()
  redoEdit()
}

async function setOrganizing(on: boolean, page = pdf.currentPage) {
  commitEditor()
  cancelTextPlacement()
  closeSearch()
  pdf.toggleGridMode(on)
  if (on) return
  pdf.setCurrentPage(page)
  // The page flow is unmounted while organizing; put the user back in place.
  await nextTick()
  scrollToPage(page, 'auto')
}

// A "page" of navigation is a whole spread in double view, which is also exactly
// one row of the continuous flow.
function onStep(delta: 1 | -1) {
  const row = rowIndexForPage(pdf.currentPage) + delta
  if (row >= 0 && row < rows.value.length) void gotoPage(firstPageOfRow(row))
}

// A row taller than the viewport pages through itself first; one that already
// fits jumps a whole row — which in double view is a whole spread.
function pageStep(dir: 1 | -1, repeat: boolean) {
  const wrap = refs.canvasWrap.value
  if (!wrap) return
  const g = geoms.value[rowIndexForPage(pdf.currentPage)]
  if (g && g.height > wrap.clientHeight) {
    wrap.scrollBy({ top: dir * (wrap.clientHeight - 40), behavior: repeat ? 'auto' : 'smooth' })
    return
  }
  onStep(dir)
}

// A spread is twice as wide as a single page, so whatever scale fitted before
// certainly doesn't now: re-anchor the fit on the page in view and, if the user
// had pinned an explicit zoom, fall back to fit-to-width rather than leaving them
// with a spread hanging off both edges.
//
// The scale is applied here and not left to the fitScale watcher: by the time that
// runs, the pages have been paired up into other rows, and the scroll position it
// would hold on to belongs to a different page.
async function changeSpread(change: () => void) {
  const page = pdf.currentPage
  change()
  setFitAnchor(page)
  if (pdf.fitMode === 'none') pdf.zoomFitWidth()
  const scale = fitScale().value
  if (scale !== null) pdf.setZoom(scale)
  await nextTick()
  scrollToPage(page, 'auto')
  // Snap to a left-hand page so spreads stay aligned across navigation.
  pdf.setCurrentPage(firstPageOfRow(rowIndexForPage(page)))
}

function onViewMode(mode: ViewMode) {
  void changeSpread(() => pdf.setViewMode(mode))
}

function onToggleGap() {
  void changeSpread(() => pdf.toggleDoublePageGap())
}

function onShortcut(e: KeyboardEvent): boolean {
  const key = e.key.toLowerCase()
  if (key === 'f') {
    if (!pdf.gridMode) openSearch()
  } else if (key === 's') void savePdf()
  else if (key === 'o') void pickAndOpenPdf()
  else if (isTyping(e.target)) return false
  else if (key === 'z' && !e.shiftKey) onUndo()
  else if (key === 'y' || (key === 'z' && e.shiftKey)) onRedo()
  else return false
  return true
}

// Typing keeps its own undo and cursor keys.
function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null
  return !!el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))
}

function onKeyDown(e: KeyboardEvent) {
  if (document.querySelector('dialog[open]')) return
  if (e.ctrlKey || e.metaKey) {
    if (!e.altKey && onShortcut(e)) e.preventDefault()
    return
  }
  if (e.key === 'Escape') {
    if (search.visible.value) closeSearch()
    else if (pdf.pendingTextPlacement) cancelTextPlacement()
    else if (pdf.gridMode) void setOrganizing(false)
    return
  }
  if (e.altKey || pdf.gridMode || isTyping(e.target)) return
  // Space presses the focused button; it must not turn the page as well.
  if (e.key === ' ' && (e.target as HTMLElement).closest('button, a, [role="button"]')) return
  const wrap = refs.canvasWrap.value
  // html/body have overflow:hidden and the wrap isn't focusable, so the browser
  // provides no keyboard scrolling of its own — every key below has to move the
  // flow explicitly. Held keys scroll instantly: a smooth animation restarted
  // every ~30ms by key repeat looks frozen.
  const behavior = e.repeat ? 'auto' : 'smooth'
  if (e.key === 'ArrowLeft') onStep(-1)
  else if (e.key === 'ArrowRight') onStep(1)
  else if (e.key === 'ArrowUp') wrap?.scrollBy({ top: -ARROW_SCROLL_PX, behavior })
  else if (e.key === 'ArrowDown') wrap?.scrollBy({ top: ARROW_SCROLL_PX, behavior })
  else if (e.key === 'PageUp' || (e.key === ' ' && e.shiftKey)) pageStep(-1, e.repeat)
  else if (e.key === 'PageDown' || e.key === ' ') pageStep(1, e.repeat)
  else if (e.key === 'Home') void gotoPage(0)
  else if (e.key === 'End') void gotoPage(pdf.pageOrder.length - 1)
  else return
  e.preventDefault()
}

function onPageRendered(e: Event) {
  const detail = (e as CustomEvent<{ uiIdx: number }>).detail
  drawTextOverlays(detail?.uiIdx)
  // The page's text was just rebuilt, so the marks on it have to be too.
  applyHighlights()
}

// pdf.js TextLayerBuilder#bindMouse, distilled. On mousedown the `endOfContent`
// sentinel is moved so its top edge sits at the press's Y position (as a
// percentage of the layer height). The sentinel covers everything below the press
// and has user-select: none, so once the cursor strays past the bottom of the
// spans the browser can't extend the selection there — it freezes at the last
// valid span. On mouseup we revert. Without this trick, dragging past the text
// snaps the selection to the topmost or bottommost span on the page.
//
// Two deliberate departures from pdf.js: the press is caught on the canvas-wrap
// rather than the layer, so a drag starting in the grey margin beside the page is
// fenced too, and the release is caught on the document, because a text drag very
// often ends outside the layer — pdf.js's layer-bound mouseup then never fires and
// the sentinel stays active with a stale top, poisoning the *next* selection.
//
// With every page stacked in one container, only the page the press landed on is
// fenced. Each page owns its sentinel and each sentinel is clipped to its own
// page, so a drag that runs on into the next page still extends normally there.
function layerUnderPress(e: MouseEvent): HTMLElement | null {
  const target = e.target as Element | null
  const direct = target?.closest<HTMLElement>('.text-layer')
  if (direct) return direct
  // Pressed in the grey margin: fence whichever page the pointer is level with.
  const wrap = refs.canvasWrap.value
  if (!wrap) return null
  for (const stage of wrap.querySelectorAll<HTMLElement>('.canvas-stage[data-rendered="1"]')) {
    const r = stage.getBoundingClientRect()
    if (e.clientY >= r.top && e.clientY <= r.bottom) {
      return stage.querySelector<HTMLElement>('.text-layer')
    }
  }
  return null
}

function onSelectionFenceDown(e: MouseEvent) {
  if (e.button !== 0 || pdf.gridMode) return
  const layer = layerUnderPress(e)
  if (!layer) return
  const end = layer.querySelector<HTMLDivElement>('.end-of-content')
  if (!end) return
  const rect = layer.getBoundingClientRect()
  // Anchor the fence at the cursor only when the press landed on a text run. A
  // press on bare layer (the gaps between runs) or outside it altogether has no
  // trustworthy anchor, so it falls back to `.active`'s top: 0 and fences the
  // whole layer — the spans paint above the sentinel, so they stay selectable
  // either way; only the empty space between them stops attracting the selection.
  if (e.target !== layer && layer.contains(e.target as Node) && rect.height > 0) {
    const r = Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height))
    end.style.top = `${(r * 100).toFixed(2)}%`
  }
  end.classList.add('active')
}

function onSelectionFenceUp() {
  const wrap = refs.canvasWrap.value
  if (!wrap) return
  for (const end of wrap.querySelectorAll<HTMLDivElement>('.end-of-content')) {
    end.style.top = ''
    end.classList.remove('active')
  }
}

// Row geometry changes for every reason that matters — zoom, page count, single
// vs double view, a page measurement landing — so this is the single place that
// keeps the render window honest.
watch(geoms, refreshRenderRange, { flush: 'post' })

// Inserted texts are drawn imperatively in scaled pixels, so they follow a zoom
// change at once rather than waiting for the debounced repaint. Added, removed or
// undone texts replace or resize the arrays.
watch(
  () => [pdf.zoom, pdf.textAnnotations, pdf.textAnnotations.length, pdf.repeatTexts, pdf.repeatTexts.length],
  () => drawTextOverlays(),
  { flush: 'post' },
)

onBeforeRouteLeave(async () => confirmLeavingDocument())

onMounted(async () => {
  window.addEventListener('keydown', onKeyDown)
  window.addEventListener('pdf:page-rendered', onPageRendered)
  refs.canvasWrap.value?.addEventListener('mousedown', onSelectionFenceDown)
  document.addEventListener('mouseup', onSelectionFenceUp)

  // If the user landed on /editor without a loaded doc, bounce back to welcome.
  if (!pdf.pdfjsDoc) {
    void router.replace({ name: 'welcome' })
    return
  }
  // Size the container before the first fit is computed, otherwise the document
  // paints one frame at 100% before the ResizeObserver reports and fit-to-width
  // lands — a visible lurch on open.
  const wrap = refs.canvasWrap.value
  if (wrap) setContainerSize(wrap.clientWidth, wrap.clientHeight)
  // Likewise pay for the first page's real box up front: fitting to the 612×792
  // placeholder and then correcting is a visible jump on any non-Letter document.
  const first = pdf.pageOrder[0]
  if (first !== undefined) await measurePage(first, pdf.rotationFor(first))
  // The rest stream in and the flow settles as they land.
  void measureAllPages()
  await nextTick()
  refreshRenderRange()
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeyDown)
  window.removeEventListener('pdf:page-rendered', onPageRendered)
  refs.canvasWrap.value?.removeEventListener('mousedown', onSelectionFenceDown)
  document.removeEventListener('mouseup', onSelectionFenceUp)
  if (scrollRaf !== null) cancelAnimationFrame(scrollRaf)
  cancelTextPlacement()
  closeSearch()
})
</script>

<template>
  <section
    class="relative flex h-full flex-col"
    :style="{
      '--page-gap': `${PDF_CONFIG.PAGE_GAP_PX}px`,
      '--page-pad': `${PDF_CONFIG.CANVAS_PADDING / 2}px`,
    }"
    v-on="dropHandlers"
  >
    <EditorToolbar
      :panel-open="panelOpen"
      @update:panel-open="onPanelToggle"
      @undo="onUndo"
      @redo="onRedo"
      @add-bookmark="onAddBookmark"
      @toggle-organize="setOrganizing(!pdf.gridMode)"
    />

    <div class="flex min-h-0 flex-1">
      <aside v-if="!pdf.gridMode" class="flex min-h-0 w-[168px] shrink-0 flex-col border-r border-line bg-panel" aria-label="Pages">
        <EditorPageList variant="sidebar" @open="gotoPage($event)" />
      </aside>

      <!-- The viewer stays mounted while organizing (hidden, with its page flow
           dropped): zoom and scrolling hold on to this very element. -->
      <div class="relative flex min-h-0 min-w-0 flex-1 flex-col bg-canvas">
        <div
          v-show="!pdf.gridMode"
          :ref="refs.canvasWrap"
          class="canvas-wrap"
          :class="`mode-${pdf.interactionMode}`"
          @scroll.passive="onScroll"
          @mousedown="onMouseDown"
        >
          <!-- Every page of the document is mounted, so the scroll height is
               real and the browser does the scrolling. Only rows near the
               viewport get a painted canvas — see shouldRenderRow. -->
          <div v-if="!pdf.gridMode" class="page-flow">
            <div
              v-for="row in rows"
              :key="row.key"
              class="page-row"
              :style="{
                height: `${geoms[row.rowIdx]?.height ?? 0}px`,
                gap: `${row.gapPx}px`,
              }"
            >
              <PdfPageView
                v-for="p in row.pages"
                :key="p.origIdx"
                :ui-idx="p.uiIdx"
                :orig-idx="p.origIdx"
                :rotation="p.rotation"
                :base-width="p.width"
                :base-height="p.height"
                :scale="pdf.zoom"
                :should-render="shouldRenderRow(row.rowIdx)"
              />
            </div>
          </div>
        </div>

        <template v-if="pdf.gridMode">
          <div class="flex h-11 shrink-0 items-center border-b border-line bg-panel px-5 text-sm text-fg-dim">
            Drag pages to reorder them. Double-click one to read it.
          </div>
          <EditorPageList variant="grid" @open="setOrganizing(false, $event)" />
        </template>
        <template v-else>
          <SearchBar />
          <EditorTextBar />
        </template>
      </div>

      <EditorSidePanel v-if="panelOpen && !pdf.gridMode" v-model:tab="panelTab" />
    </div>

    <EditorStatusBar
      v-if="!pdf.gridMode"
      @goto="gotoPage($event)"
      @step="onStep"
      @zoom-in="zoom.onZoomInClick"
      @zoom-out="zoom.onZoomOutClick"
      @fit-width="zoom.onZoomFitWidthClick"
      @fit-page="zoom.onZoomFitPageClick"
      @view-mode="onViewMode"
      @toggle-gap="onToggleGap"
    />

    <BookmarkModal v-model:open="showBookmarkModal" @added="onBookmarkAdded" />
    <SelectionToolbar v-if="!pdf.gridMode" @bookmark="onAddBookmark" />

    <div
      v-if="fileOver"
      class="pointer-events-none fixed inset-x-3 top-24 bottom-3 z-30 grid place-items-center rounded-card border-2 border-dashed border-accent bg-accent-soft"
    >
      <p class="text-lg font-semibold text-accent-ink">Drop to open this PDF instead</p>
    </div>
  </section>
</template>

<style scoped>
/* The scroll container for the continuous page flow. Pixel-precise positioning,
 * so this stays hand-written CSS rather than Tailwind. */
.canvas-wrap {
  flex: 1 1 0;
  min-height: 0;
  overflow: auto;
  /* Reserve the scrollbar track at all times. Otherwise fit-to-width depends on
   * whether a vertical scrollbar happens to be showing — which is decided by the
   * very scale being computed, a loop that oscillates by the scrollbar's width. */
  scrollbar-gutter: stable;
  overscroll-behavior: contain;
  position: relative;
}

/* The flow's gap and padding are the CSS half of the geometry computed in
 * useViewerScroll — a disagreement of either lands every scroll-to-page off by
 * that much — so both come straight from PDF_CONFIG via the custom properties
 * bound on the root element rather than being repeated as literals here. */
.page-flow {
  display: flex;
  flex-direction: column;
  /* "safe" keeps the top-left corner of an over-wide page reachable instead of
   * letting centring push it past the scroll origin. */
  align-items: safe center;
  gap: var(--page-gap);
  /* Padding sits on the flow, not on the scroll container: Chromium drops a
   * scroll container's end padding once its content overflows. */
  padding: var(--page-pad);
  width: max-content;
  min-width: 100%;
}

.page-row {
  display: flex;
  align-items: flex-start;
  flex-shrink: 0;
}
</style>

<style>
/* Global rules — these target imperatively-rendered DOM (text-layer spans, the
 * placed-text overlay, the inline editor), so they can't live in <style scoped>. */

body.text-dragging,
body.text-dragging * {
  cursor: var(--cursor-grabbing) !important;
  user-select: none !important;
}

/* Cursor overrides for the page area. The tokens are defined in main.css; they
 * exist because a machine configured with a white system pointer has no visible
 * cursor over a white PDF page. */
.canvas-wrap {
  cursor: var(--cursor-default);
}
.canvas-wrap.panning,
.canvas-wrap.panning * {
  cursor: var(--cursor-grabbing) !important;
  user-select: none !important;
}
.canvas-wrap.placing-text,
.canvas-wrap.placing-text * {
  cursor: var(--cursor-crosshair) !important;
}

/* Text layer — selectable text over the canvas */
.text-layer {
  position: absolute;
  inset: 0;
  overflow: hidden;
  opacity: 1;
  line-height: 1;
  pointer-events: auto;
  z-index: 2;
  cursor: var(--cursor-text);
  forced-color-adjust: none;
  user-select: text !important;
  -webkit-user-select: text !important;
}
/* The <br> siblings mark visual line ends so a multi-line selection copies out
 * with its line breaks intact. They're absolutely positioned for the same reason
 * pdf.js does it: out of flow they can't push the spans around, and Chromium
 * still serialises them as newlines. */
.text-layer span,
.text-layer br {
  color: transparent;
  position: absolute;
  white-space: pre;
  cursor: var(--cursor-text);
  transform-origin: 0% 0%;
  user-select: text !important;
  -webkit-user-select: text !important;
}

/* Pan mode: text-layer must not capture mousedowns or show a text cursor — the user
 * wants to drag, not select. Disabling pointer-events lets clicks fall through to the
 * canvas-wrap mousedown handler, which starts the pan. */
.canvas-wrap.mode-pan {
  cursor: var(--cursor-grab);
}
/* pdf.js endOfContent technique. The sentinel sits below the spans (z-index: -1)
 * with user-select: none. On mousedown its top is set to the click's Y % so it
 * covers everything below the click; if the cursor strays past the bottom of the
 * spans during the drag, it lands on this sentinel and the browser can't extend
 * the selection — the selection freezes at the last valid span instead of
 * snapping all the way to the end of the page. */
.text-layer .end-of-content {
  display: block;
  position: absolute;
  inset: 100% 0 0;
  z-index: -1;
  cursor: var(--cursor-default);
  user-select: none !important;
  -webkit-user-select: none !important;
}
.text-layer .end-of-content.active {
  top: 0;
}

.canvas-wrap.mode-pan .text-layer,
.canvas-wrap.mode-pan .text-layer span,
.canvas-wrap.mode-pan .text-layer br {
  pointer-events: none;
  cursor: var(--cursor-grab);
  user-select: none !important;
  -webkit-user-select: none !important;
}

.text-layer ::selection {
  background: var(--color-paper-selection);
  color: transparent;
}
/* Find-in-document hits, painted by useTextSearch through CSS.highlights. */
::highlight(search-hit) {
  background-color: var(--color-paper-hit);
}
::highlight(search-current) {
  background-color: var(--color-paper-hit-current);
}

/* Text the user added to the page. */
.text-overlay {
  position: absolute;
  inset: 0;
  pointer-events: none;
  z-index: 3;
}
.text-overlay .placed-text {
  position: absolute;
  white-space: pre;
  pointer-events: auto;
  cursor: var(--cursor-grab);
  user-select: none;
  outline: 1px dashed transparent;
  outline-offset: 2px;
}
.text-overlay .placed-text:hover,
.text-overlay .placed-text.dragging {
  outline-color: var(--color-paper-accent);
}
.text-overlay .placed-text:focus-visible {
  outline: 2px solid var(--color-paper-accent);
}
.text-overlay .placed-text.dragging {
  cursor: var(--cursor-grabbing);
}
.text-overlay .inline-text-editor {
  position: absolute;
  pointer-events: auto;
  white-space: pre;
  outline: 2px solid var(--color-paper-accent);
  outline-offset: 3px;
  caret-color: var(--color-paper-accent);
  min-width: 1ch;
  user-select: text;
  z-index: 4;
}
.text-overlay .inline-text-editor::selection {
  background: var(--color-paper-selection);
}
</style>
