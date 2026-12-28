// Text overlay: renders placed text + repeat-text annotations imperatively into each
// page's overlay div, plus the inline contenteditable editor. Its formatting controls
// are a normal component (EditorTextBar.vue) driven by the `editing` state below.
//
// Why imperative: each annotation needs precise pixel positioning that scales with
// pdf.zoom, plus drag-to-move with mouse listeners on document. Wrapping each in a Vue
// component adds a layer of reactivity churn for no benefit. We DO source the data
// from the Pinia store, so the rest of the app stays reactive.
//
// The continuous viewer has one overlay per page rather than one for "the current
// page", so every function here takes the page it is acting on. Only pages that are
// currently painted get an overlay built; repeat texts are drawn onto each of them.

import { shallowRef } from 'vue'
import { PDF_CONFIG, usePdfStore, type TextAnnotation } from '@/stores/pdf'
import { offerUndo, recordEdit } from '@/composables/useEditHistory'
import { useEditorRefs } from '@/composables/useEditorRefs'
import {
  pageElsAt,
  pageElsAtPoint,
  pageElsForOrig,
  renderedPageEls,
  type PageEls,
} from '@/composables/usePageElements'
import { pageSize } from '@/composables/usePageMetrics'
import {
  movePlacement,
  placementFromView,
  TEXT_LINE_HEIGHT,
  viewPlacement,
  type PageGeometry,
} from '@/utils/annotationGeometry'
import { cssFontFamily, unrotatedDims, type FontFamily } from '@/utils/pdf'

export interface TextStyleOptions {
  font: FontFamily
  size: number
  color: string
  bold: boolean
  italic: boolean
  underline: boolean
}

export interface EditingState {
  // A working copy. The annotation in the store changes only when the edit is
  // committed, so cancelling needs nothing put back.
  draft: TextAnnotation
  isRepeat: boolean
  isNew: boolean
}

interface ActiveEditor extends EditingState {
  el: HTMLDivElement
  // Null for a new text.
  source: TextAnnotation | null
  sourceIsRepeat: boolean
  // The page the editor sits on, by original index: UI positions shift when pages
  // are moved or deleted while the editor is open.
  origIdx: number
}

export const TEXT_SIZE_MIN = 6
export const TEXT_SIZE_MAX = 200
const NUDGE = 1
const NUDGE_LARGE = 10

// The next new text starts out the way the last one was left.
let nextStyle: TextStyleOptions = {
  font: 'helvetica',
  size: 14,
  color: '#111111',
  bold: false,
  italic: false,
  underline: false,
}

let active: ActiveEditor | null = null
const editing = shallowRef<EditingState | null>(null)

// Per-element back-reference to the annotation it renders, so the element for a
// given annotation can be found without assigning and tracking DOM ids.
const PLACED_TEXT_ANN = new WeakMap<HTMLElement, TextAnnotation>()

export function useTextEditing() {
  return { editing }
}

export function isEditorActive(): boolean {
  return active !== null
}

function publishEditing(): void {
  editing.value = active
    ? { draft: { ...active.draft }, isRepeat: active.isRepeat, isNew: active.isNew }
    : null
}

// Chromium doesn't dispatch `blur` when a focused element is removed from the
// DOM, so a page unmounting under an open editor (grid mode, a new document)
// would strand the singleton on a detached node: isEditorActive() would stay
// true forever and the wrap's mousedown chain would early-return for good.
export function commitEditorForPage(origIdx: number): void {
  if (active?.origIdx === origIdx) commitEditor()
}

// Open the inline editor for an annotation that already lives in the store. The
// caller is responsible for scrolling the page into view first.
export function editAnnotation(ann: TextAnnotation, isRepeat: boolean, uiIdx: number): void {
  const els = pageElsAt(uiIdx)
  if (els) openEditor(ann, isRepeat, false, els)
}

export function removeAnnotation(ann: TextAnnotation, isRepeat: boolean): void {
  const pdf = usePdfStore()
  if (isRepeat) pdf.removeRepeatText(ann)
  else pdf.removeTextAnnotation(ann)
  recordEdit()
  offerUndo(isRepeat ? 'Text removed from every page' : 'Text removed')
}

// ---- Drawing ---------------------------------------------------------------

// Rebuilds the overlay for one page, or for every painted page when called with
// no argument. Pages outside the render window have no canvas and no overlay, so
// skipping them keeps this O(visible pages) rather than O(document).
export function drawTextOverlays(uiIdx?: number): void {
  if (uiIdx !== undefined) {
    const els = pageElsAt(uiIdx)
    if (els) drawPageOverlay(els)
    return
  }
  const seen = new Set<number>()
  for (const els of renderedPageEls()) {
    seen.add(els.origIdx)
    drawPageOverlay(els)
  }
  // The page holding an open editor is pinned even when it is no longer painted.
  if (active && !seen.has(active.origIdx)) {
    const els = pageElsForOrig(active.origIdx)
    if (els) drawPageOverlay(els)
  }
}

function drawPageOverlay(els: PageEls): void {
  const pdf = usePdfStore()
  // Everything except the open editor, which would lose focus and its undo stack
  // if it were taken out and put back.
  for (const child of [...els.textOverlay.children]) {
    if (child !== active?.el) child.remove()
  }

  const perPage = pdf.textAnnotations
    .filter((a) => a.pageOriginalIdx === els.origIdx)
    .map((ann) => ({ ann, repeat: false }))
  const repeats = pdf.repeatTexts.map((ann) => ({ ann, repeat: true }))
  const nodes = [...perPage, ...repeats]
    // Only the instance on the page being edited is hidden; a repeat text stays
    // visible on all the other pages while its twin is open in the editor.
    .filter(({ ann }) => !(active?.source === ann && active.origIdx === els.origIdx))
    .map(({ ann, repeat }) => makePlacedTextEl(ann, repeat, els))
  els.textOverlay.prepend(...nodes)

  if (active?.origIdx === els.origIdx) styleTextEl(active.el, active.draft, active.isRepeat, els.origIdx)
}

function makePlacedTextEl(ann: TextAnnotation, isRepeat: boolean, els: PageEls): HTMLDivElement {
  const el = document.createElement('div')
  el.className = 'placed-text'
  el.textContent = ann.text
  el.tabIndex = 0
  el.setAttribute('role', 'button')
  el.setAttribute('aria-label', `${isRepeat ? 'Text on every page' : 'Text'}: ${ann.text}. Enter to edit, arrow keys to move, Delete to remove.`)
  PLACED_TEXT_ANN.set(el, ann)
  styleTextEl(el, ann, isRepeat, els.origIdx)
  el.addEventListener('mousedown', (e) => onTextMouseDown(e, el, ann, isRepeat, els))
  el.addEventListener('keydown', (e) => onTextKeyDown(e, ann, isRepeat, els))
  return el
}

// A page's rotation and unrotated dimensions, from the measured page box.
function pageGeometry(origIdx: number): PageGeometry {
  const rotation = usePdfStore().rotationFor(origIdx)
  const size = pageSize(origIdx, rotation)
  return { rotation, ...unrotatedDims(size.width, size.height, rotation) }
}

function styleTextEl(el: HTMLElement, ann: TextAnnotation, isRepeat: boolean, origIdx: number): void {
  const scale = usePdfStore().zoom
  const { cx, cy, angle } = viewPlacement(ann, isRepeat, pageGeometry(origIdx))
  Object.assign(el.style, {
    left: `${cx * scale}px`,
    top: `${cy * scale}px`,
    fontSize: `${ann.size * scale}px`,
    lineHeight: String(TEXT_LINE_HEIGHT),
    color: ann.color,
    fontFamily: cssFontFamily(ann.font),
    fontWeight: ann.bold ? '700' : '400',
    fontStyle: ann.italic ? 'italic' : 'normal',
    textDecoration: ann.underline ? 'underline' : 'none',
    transformOrigin: '0 0',
    transform: angle ? `rotate(${angle}deg)` : '',
  })
}

// Repositions every rendered element that draws this annotation — one per
// painted page for a repeat text, exactly one otherwise.
function syncAnnotationEls(ann: TextAnnotation, isRepeat: boolean): void {
  for (const els of renderedPageEls()) {
    for (const el of els.textOverlay.querySelectorAll<HTMLElement>('.placed-text')) {
      if (PLACED_TEXT_ANN.get(el) === ann) styleTextEl(el, ann, isRepeat, els.origIdx)
    }
  }
}

// ---- Moving ----------------------------------------------------------------

function onTextMouseDown(
  e: MouseEvent,
  el: HTMLDivElement,
  ann: TextAnnotation,
  isRepeat: boolean,
  els: PageEls,
): void {
  const pdf = usePdfStore()
  if (pdf.pendingTextPlacement || e.button !== 0) return
  e.preventDefault()
  e.stopPropagation()
  // Pressing on another text finishes the one being typed, then acts on this one.
  if (active) {
    commitEditor()
    const redrawn = findTextEl(ann, els)
    if (!redrawn) return
    el = redrawn
  }
  el.focus({ preventScroll: true })
  const startX = e.clientX
  const startY = e.clientY
  const origin = { x: ann.x, y: ann.y }
  const geom = pageGeometry(els.origIdx)
  let moved = false

  function onMove(ev: MouseEvent) {
    const dx = ev.clientX - startX
    const dy = ev.clientY - startY
    // Nothing moves until it's clearly a drag, or every click to edit would also
    // shift the text by a pixel.
    if (!moved && Math.abs(dx) + Math.abs(dy) <= PDF_CONFIG.TEXT_DRAG_THRESHOLD_PX) return
    if (!moved) {
      moved = true
      el.classList.add('dragging')
      document.body.classList.add('text-dragging')
    }
    Object.assign(ann, movePlacement(origin, dx / pdf.zoom, dy / pdf.zoom, isRepeat, geom))
    // A repeat text is drawn on every painted page, so dragging one carries its
    // twins along.
    syncAnnotationEls(ann, isRepeat)
  }
  function onUp() {
    document.removeEventListener('mousemove', onMove)
    document.removeEventListener('mouseup', onUp)
    window.removeEventListener('blur', onUp)
    el.classList.remove('dragging')
    document.body.classList.remove('text-dragging')
    if (moved) recordEdit()
    else openEditor(ann, isRepeat, false, els)
  }
  document.addEventListener('mousemove', onMove)
  document.addEventListener('mouseup', onUp)
  // A release outside the window is never delivered.
  window.addEventListener('blur', onUp)
}

function onTextKeyDown(e: KeyboardEvent, ann: TextAnnotation, isRepeat: boolean, els: PageEls): void {
  if (e.ctrlKey || e.metaKey || e.altKey) return
  if (e.key === 'Enter' || e.key === ' ') {
    openEditor(ann, isRepeat, false, els)
  } else if (e.key === 'Delete' || e.key === 'Backspace') {
    removeAnnotation(ann, isRepeat)
  } else if (e.key.startsWith('Arrow')) {
    const step = e.shiftKey ? NUDGE_LARGE : NUDGE
    const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0
    const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0
    Object.assign(ann, movePlacement(ann, dx, dy, isRepeat, pageGeometry(els.origIdx)))
    syncAnnotationEls(ann, isRepeat)
    recordEdit()
  } else {
    return
  }
  e.preventDefault()
  e.stopPropagation()
}

function findTextEl(ann: TextAnnotation, els: PageEls): HTMLDivElement | null {
  for (const el of els.textOverlay.querySelectorAll<HTMLDivElement>('.placed-text')) {
    if (PLACED_TEXT_ANN.get(el) === ann) return el
  }
  return null
}

// ---- Placing ---------------------------------------------------------------

export function startTextPlacement(): void {
  commitEditor()
  usePdfStore().pendingTextPlacement = true
  useEditorRefs().canvasWrap.value?.classList.add('placing-text')
}

export function cancelTextPlacement(): void {
  usePdfStore().pendingTextPlacement = false
  useEditorRefs().canvasWrap.value?.classList.remove('placing-text')
}

export function placePendingTextAt(clientX: number, clientY: number): boolean {
  const pdf = usePdfStore()
  const els = pdf.pendingTextPlacement ? pageElsAtPoint(clientX, clientY) : null
  if (!els) return false
  const r = els.canvas.getBoundingClientRect()
  const position = placementFromView(
    (clientX - r.left) / pdf.zoom,
    (clientY - r.top) / pdf.zoom,
    false,
    pageGeometry(els.origIdx),
  )
  cancelTextPlacement()
  openEditor({ ...position, ...nextStyle, text: '' }, false, true, els)
  return true
}

// ---- Editing ---------------------------------------------------------------

function openEditor(ann: TextAnnotation, isRepeat: boolean, isNew: boolean, els: PageEls): void {
  commitEditor()

  const el = document.createElement('div')
  el.className = 'inline-text-editor'
  // Plain text only: pasted formatting could neither be shown faithfully nor saved.
  el.contentEditable = 'plaintext-only'
  el.spellcheck = false
  el.setAttribute('role', 'textbox')
  el.setAttribute('aria-multiline', 'true')
  el.setAttribute('aria-label', 'Text on the page')
  el.textContent = ann.text
  el.addEventListener('mousedown', (e) => e.stopPropagation())
  el.addEventListener('keydown', onEditorKeydown)
  el.addEventListener('blur', () => {
    setTimeout(() => {
      if (active?.el !== el) return
      const focused = document.activeElement
      if (focused === el || focused?.closest('[data-text-bar]')) return
      commitEditor()
    }, 0)
  })

  active = {
    el,
    draft: { ...ann },
    source: isNew ? null : ann,
    sourceIsRepeat: isRepeat,
    isRepeat,
    isNew,
    origIdx: els.origIdx,
  }
  els.textOverlay.append(el)
  drawPageOverlay(els)
  publishEditing()
  focusEditor()
}

function focusEditor(): void {
  if (!active) return
  active.el.focus({ preventScroll: true })
  const range = document.createRange()
  range.selectNodeContents(active.el)
  range.collapse(false)
  const sel = window.getSelection()
  sel?.removeAllRanges()
  sel?.addRange(range)
}

export function updateEditingStyle(patch: Partial<TextStyleOptions>): void {
  if (!active) return
  Object.assign(active.draft, patch)
  styleTextEl(active.el, active.draft, active.isRepeat, active.origIdx)
  publishEditing()
}

export function setEditingRepeat(isRepeat: boolean): void {
  if (!active || active.isRepeat === isRepeat) return
  // The two kinds measure their position differently; convert, so the text stays
  // where the user sees it.
  const geom = pageGeometry(active.origIdx)
  const { cx, cy } = viewPlacement(active.draft, active.isRepeat, geom)
  Object.assign(active.draft, placementFromView(cx, cy, isRepeat, geom))
  active.isRepeat = isRepeat
  styleTextEl(active.el, active.draft, isRepeat, active.origIdx)
  publishEditing()
}

export function refocusEditor(): void {
  active?.el.focus({ preventScroll: true })
}

function onEditorKeydown(e: KeyboardEvent): void {
  if (!active) return
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault()
    e.stopPropagation()
    commitEditor()
    return
  }
  if (e.key === 'Escape') {
    e.preventDefault()
    e.stopPropagation()
    cancelEditor()
    return
  }
  if (!e.ctrlKey && !e.metaKey) return
  const style = ({ b: 'bold', i: 'italic', u: 'underline' } as const)[e.key.toLowerCase() as 'b' | 'i' | 'u']
  if (!style) return
  e.preventDefault()
  updateEditingStyle({ [style]: !active.draft[style] })
}

function closeEditor(): ActiveEditor | null {
  const closed = active
  active = null
  closed?.el.remove()
  publishEditing()
  return closed
}

export function cancelEditor(): void {
  if (closeEditor()) drawTextOverlays()
}

export function commitEditor(): void {
  if (!active) return
  const text = active.el.innerText.replace(/\u00a0/g, ' ').trimEnd()
  const { draft, source, sourceIsRepeat, isRepeat, origIdx } = closeEditor() as ActiveEditor
  const pdf = usePdfStore()

  if (!text.trim()) {
    if (source) removeAnnotation(source, sourceIsRepeat)
    drawTextOverlays()
    return
  }

  const { font, size, color, bold, italic, underline } = draft
  nextStyle = { font, size, color, bold, italic, underline }
  draft.text = text
  if (isRepeat) delete draft.pageOriginalIdx
  else draft.pageOriginalIdx = origIdx

  if (source && sourceIsRepeat === isRepeat) {
    Object.assign(source, draft)
  } else {
    if (source && sourceIsRepeat) pdf.removeRepeatText(source)
    else if (source) pdf.removeTextAnnotation(source)
    if (isRepeat) pdf.addRepeatText(draft)
    else pdf.addTextAnnotation(draft)
  }
  recordEdit()
  drawTextOverlays()
}
