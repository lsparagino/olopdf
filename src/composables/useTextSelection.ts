// Selecting page text with the mouse. The browser still owns the selection itself
// — highlight, Ctrl+C, screen readers — but where it starts and ends is worked out
// here, from the geometry of the page (see utils/textSelection for why).

import {
  buildBlocks,
  locateText,
  toRunFrame,
  wordAround,
  type SelectionBlock,
  type SelectionLine,
  type SelectionRun,
  type TextSpot,
} from '@/utils/textSelection'

interface LayerText {
  blocks: SelectionBlock[]
  // Text and span of every run, blank ones included.
  texts: string[]
  spans: HTMLElement[]
}

interface Caret {
  node: Node
  offset: number
}

interface PointerText {
  block: SelectionBlock
  caret: Caret
  // What a double or triple click would take here.
  word(): [Caret, Caret]
  line(): [Caret, Caret]
}

type Unit = 'char' | 'word' | 'line'

const DRAG_THRESHOLD_PX = 3
const AUTOSCROLL_EDGE_PX = 28
const AUTOSCROLL_MAX_STEP_PX = 40

const layers = new WeakMap<HTMLElement, LayerText>()
let stopDrag: (() => void) | null = null

// Called by the renderer each time it rebuilds a page's text.
export function registerLayerText(layer: HTMLElement, runs: SelectionRun[], spans: HTMLElement[]): void {
  layers.set(layer, { blocks: buildBlocks(runs), texts: spans.map((s) => s.textContent ?? ''), spans })
}

// ---- From a point to a position in the text --------------------------------

function textLayerNear(wrap: HTMLElement, x: number, y: number): HTMLElement | null {
  let best: HTMLElement | null = null
  let bestDistance = Infinity
  for (const layer of wrap.querySelectorAll<HTMLElement>('.canvas-stage[data-rendered="1"] .text-layer')) {
    if (!layers.get(layer)?.blocks.length) continue
    const r = layer.getBoundingClientRect()
    const d = Math.hypot(Math.max(r.left - x, 0, x - r.right), Math.max(r.top - y, 0, y - r.bottom))
    if (d < bestDistance) {
      best = layer
      bestDistance = d
    }
  }
  return best
}

// Measured on the span rather than estimated: the DOM font's letters aren't as
// wide as the painted ones, and only the run as a whole is stretched to fit.
function offsetInRun(span: HTMLElement, origin: DOMRect, run: SelectionRun, u: number): number {
  const node = span.firstChild
  if (!node) return 0
  const length = run.str.length
  const range = document.createRange()
  function middleOf(i: number): number {
    range.setStart(node as Node, i)
    range.setEnd(node as Node, i + 1)
    const r = range.getBoundingClientRect()
    return toRunFrame((r.left + r.right) / 2 - origin.left, (r.top + r.bottom) / 2 - origin.top, run.angle).u
  }
  const rightToLeft = length > 1 && middleOf(0) > middleOf(length - 1)
  let lo = 0
  let hi = length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    const passed = rightToLeft ? middleOf(mid) > u : middleOf(mid) < u
    if (passed) lo = mid + 1
    else hi = mid
  }
  // Never between the two halves of an emoji or another astral character.
  const code = run.str.charCodeAt(lo)
  return lo > 0 && code >= 0xdc00 && code <= 0xdfff ? lo - 1 : lo
}

function textAt(wrap: HTMLElement, x: number, y: number, from?: SelectionBlock): PointerText | null {
  const layer = textLayerNear(wrap, x, y)
  const text = layer && layers.get(layer)
  if (!layer || !text) return null
  const { spans, texts } = text
  const origin = layer.getBoundingClientRect()
  const hit = locateText(text.blocks, x - origin.left, y - origin.top, from)
  if (!hit) return null
  const spot = { index: hit.run.index, offset: offsetInRun(spans[hit.run.index], origin, hit.run, hit.u) }

  function caretAt({ index, offset }: TextSpot): Caret {
    return { node: spans[index].firstChild ?? spans[index], offset }
  }
  return {
    block: hit.block,
    caret: caretAt(spot),
    // The letter under the pointer, not the gap nearest to it: a click on the
    // right half of a word's last letter still means that word.
    word: () => wordUnder(hit.line, texts, spot, hit.u, hit.run, spans, origin).map(caretAt) as [Caret, Caret],
    line: () => lineEnds(hit.line).map(caretAt) as [Caret, Caret],
  }
}

function wordUnder(
  line: SelectionLine,
  texts: string[],
  spot: TextSpot,
  u: number,
  run: SelectionRun,
  spans: HTMLElement[],
  origin: DOMRect,
): [TextSpot, TextSpot] {
  let offset = spot.offset
  const node = spans[spot.index].firstChild
  if (node && offset > 0) {
    const range = document.createRange()
    range.setStart(node, offset - 1)
    range.setEnd(node, offset)
    const r = range.getBoundingClientRect()
    const corners = [
      toRunFrame(r.left - origin.left, r.top - origin.top, run.angle).u,
      toRunFrame(r.right - origin.left, r.bottom - origin.top, run.angle).u,
    ]
    if (offset === run.str.length || (u >= Math.min(...corners) && u < Math.max(...corners))) offset--
  }
  return wordAround(line, texts, { index: spot.index, offset })
}

function lineEnds(line: SelectionLine): [TextSpot, TextSpot] {
  const first = line.runs.reduce((a, b) => (b.index < a.index ? b : a))
  const last = line.runs.reduce((a, b) => (b.index > a.index ? b : a))
  return [
    { index: first.index, offset: 0 },
    { index: last.index, offset: last.str.length },
  ]
}

// ---- The drag --------------------------------------------------------------

function isBefore(a: Caret, b: Caret): boolean {
  if (a.node === b.node) return a.offset < b.offset
  return (a.node.compareDocumentPosition(b.node) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
}

function select(from: Caret, to: Caret): void {
  const selection = window.getSelection()
  if (!selection || !from.node.isConnected || !to.node.isConnected) return
  selection.setBaseAndExtent(from.node, from.offset, to.node, to.offset)
}

function unitAt(text: PointerText, unit: Unit): [Caret, Caret] {
  if (unit === 'word') return text.word()
  if (unit === 'line') return text.line()
  return [text.caret, text.caret]
}

// Where the current selection started, when Shift+click should extend it.
function currentAnchor(): Caret | null {
  const selection = window.getSelection()
  const node = selection?.anchorNode
  if (!selection || !node?.parentElement?.closest('.text-layer')) return null
  return { node, offset: selection.anchorOffset }
}

export function startTextSelection(e: MouseEvent, wrap: HTMLElement): void {
  const bounds = wrap.getBoundingClientRect()
  // A press on the scrollbar is the browser's.
  if (e.clientX >= bounds.left + wrap.clientWidth || e.clientY >= bounds.top + wrap.clientHeight) return
  stopDrag?.()
  // This also cancels the focus change a press normally makes, so do that part.
  e.preventDefault()
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur()

  const pressed = textAt(wrap, e.clientX, e.clientY)
  const extending = e.shiftKey ? currentAnchor() : null
  if (!extending) window.getSelection()?.removeAllRanges()
  if (!pressed) return

  const unit: Unit = e.detail >= 3 ? 'line' : e.detail === 2 ? 'word' : 'char'
  const anchor: [Caret, Caret] = extending ? [extending, extending] : unitAt(pressed, unit)
  const from = pressed.block
  let x = e.clientX
  let y = e.clientY
  let moved = extending !== null || unit !== 'char'
  let frame = 0

  function extend(): void {
    const text = textAt(wrap, x, y, from)
    if (!text) return
    const [start, end] = unitAt(text, unit)
    // Growing backwards keeps the far side of the first word or line selected.
    if (isBefore(start, anchor[0])) select(anchor[1], start)
    else select(anchor[0], isBefore(end, anchor[1]) ? anchor[1] : end)
  }

  // Calling off the browser's own drag also calls off its scrolling at the edges.
  function scrollStep(): void {
    const view = wrap.getBoundingClientRect()
    function push(at: number, from: number, to: number): number {
      const past = Math.max(at - (to - AUTOSCROLL_EDGE_PX), 0) - Math.max(from + AUTOSCROLL_EDGE_PX - at, 0)
      return Math.max(-AUTOSCROLL_MAX_STEP_PX, Math.min(AUTOSCROLL_MAX_STEP_PX, past / 1.5))
    }
    const dx = push(x, view.left, view.left + wrap.clientWidth)
    const dy = push(y, view.top, view.top + wrap.clientHeight)
    if (moved && (dx !== 0 || dy !== 0)) wrap.scrollBy(dx, dy)
    frame = requestAnimationFrame(scrollStep)
  }

  function onMove(ev: MouseEvent): void {
    // The release happened where this window couldn't see it.
    if ((ev.buttons & 1) === 0) {
      stop()
      return
    }
    x = ev.clientX
    y = ev.clientY
    if (!moved && Math.hypot(x - e.clientX, y - e.clientY) < DRAG_THRESHOLD_PX) return
    moved = true
    extend()
  }
  function onScroll(): void {
    if (moved) extend()
  }
  function stop(): void {
    cancelAnimationFrame(frame)
    window.removeEventListener('mousemove', onMove)
    window.removeEventListener('mouseup', stop)
    window.removeEventListener('blur', stop)
    wrap.removeEventListener('scroll', onScroll)
    stopDrag = null
  }

  if (moved) extend()
  window.addEventListener('mousemove', onMove)
  window.addEventListener('mouseup', stop)
  window.addEventListener('blur', stop)
  wrap.addEventListener('scroll', onScroll, { passive: true })
  frame = requestAnimationFrame(scrollStep)
  stopDrag = stop
}

// ---- Surviving repaints ----------------------------------------------------

// A selection may run over pages that have scrolled out of view. Their text has
// to stay, or it would be missing from what gets copied.
export function hasSelectedText(layer: HTMLElement): boolean {
  const selection = window.getSelection()
  return !!selection && !selection.isCollapsed && selection.containsNode(layer, true)
}

// Zooming rebuilds the spans the selection is attached to; this puts it back on
// the same characters.
export function replaceLayerContent(layer: HTMLElement, content: DocumentFragment, spans: HTMLElement[]): void {
  const old = layers.get(layer)
  const selection = window.getSelection()
  function locate(node: Node | null | undefined): number {
    return node && old && layer.contains(node) ? old.spans.findIndex((s) => s.contains(node)) : -1
  }
  const anchor = { node: selection?.anchorNode, offset: selection?.anchorOffset ?? 0, run: locate(selection?.anchorNode) }
  const focus = { node: selection?.focusNode, offset: selection?.focusOffset ?? 0, run: locate(selection?.focusNode) }
  layer.replaceChildren(content)
  if (!selection || (anchor.run < 0 && focus.run < 0)) return
  // The layer may now hold the text of a different page.
  if (spans.length !== old?.spans.length) return
  const [from, to] = [anchor, focus].map(({ node, offset, run }) => ({
    node: run >= 0 ? (spans[run].firstChild ?? spans[run]) : node,
    offset,
  }))
  if (from.node && to.node) select(from as Caret, to as Caret)
}
