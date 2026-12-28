// Finds the piece of text a pointer position means.
//
// The browser can't do this for a PDF: the text layer is a pile of absolutely
// positioned spans, and everything between them — line spacing, word gaps, the
// gutter between columns — belongs to no text. Asked about such a point, Chromium
// falls back to document order and the selection leaps to the end of the page.
//
// So runs are grouped into lines and lines into blocks (a paragraph, a column, a
// table cell), and a point resolves block first, then line, then run. Settling
// the block first is what keeps a drag past the end of a short line in its own
// column instead of hopping to the neighbouring one, which may well be closer.

export interface SelectionRun {
  // Position among all runs of the page, blank ones included.
  index: number
  str: string
  // Radians, clockwise on screen.
  angle: number
  // Box in the run's own frame: u along the baseline, v from top to bottom.
  u0: number
  u1: number
  v0: number
  v1: number
}

export interface SelectionLine {
  runs: SelectionRun[]
  u0: number
  u1: number
  v0: number
  v1: number
}

export interface SelectionBlock {
  angle: number
  lines: SelectionLine[]
  u0: number
  u1: number
  v0: number
  v1: number
}

export interface TextHit {
  block: SelectionBlock
  line: SelectionLine
  run: SelectionRun
  // Where the point falls along the run's baseline.
  u: number
}

type Box = Pick<SelectionLine, 'u0' | 'u1' | 'v0' | 'v1'>

// All relative to the height of the text. A gap wider than this inside a row
// separates columns or table cells rather than words.
const MAX_WORD_GAP = 1.6
const MAX_LINE_GAP = 1
const MIN_ROW_OVERLAP = 0.4
const SAME_ANGLE = 0.02
// How much nearer another column has to be before it takes over a drag.
const COLUMN_LOYALTY = 3

export function toRunFrame(x: number, y: number, angle: number): { u: number; v: number } {
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  return { u: x * cos + y * sin, v: y * cos - x * sin }
}

export function makeRun(
  index: number,
  str: string,
  left: number,
  top: number,
  width: number,
  height: number,
  angle: number,
): SelectionRun {
  const { u, v } = toRunFrame(left, top, angle)
  return { index, str, angle, u0: u, u1: u + width, v0: v, v1: v + height }
}

function grow(box: Box, by: Box): void {
  box.u0 = Math.min(box.u0, by.u0)
  box.u1 = Math.max(box.u1, by.u1)
  box.v0 = Math.min(box.v0, by.v0)
  box.v1 = Math.max(box.v1, by.v1)
}

function overlap(a0: number, a1: number, b0: number, b1: number): number {
  return Math.min(a1, b1) - Math.max(a0, b0)
}

function continuesLine(line: SelectionLine, run: SelectionRun): boolean {
  const height = Math.min(line.v1 - line.v0, run.v1 - run.v0)
  // Partial overlap is enough: superscripts sit higher and are smaller.
  if (overlap(line.v0, line.v1, run.v0, run.v1) < height * MIN_ROW_OVERLAP) return false
  const gap = Math.max(run.u0 - line.u1, line.u0 - run.u1)
  return gap < Math.max(line.v1 - line.v0, run.v1 - run.v0) * MAX_WORD_GAP
}

function continuesBlock(block: SelectionBlock, line: SelectionLine): boolean {
  const last = block.lines[block.lines.length - 1]
  const height = Math.max(last.v1 - last.v0, line.v1 - line.v0)
  if ((line.v0 + line.v1) / 2 <= (last.v0 + last.v1) / 2) return false
  if (line.v0 - last.v1 > height * MAX_LINE_GAP) return false
  // Side by side rather than one under the other: another cell or column.
  if (overlap(last.v0, last.v1, line.v0, line.v1) > height * MIN_ROW_OVERLAP) return false
  return overlap(block.u0, block.u1, line.u0, line.u1) > 0
}

// `runs` in page order, without the blank ones.
export function buildBlocks(runs: SelectionRun[]): SelectionBlock[] {
  const lines: Array<{ angle: number; line: SelectionLine }> = []
  for (const run of runs) {
    const last = lines[lines.length - 1]
    if (last && Math.abs(last.angle - run.angle) < SAME_ANGLE && continuesLine(last.line, run)) {
      last.line.runs.push(run)
      grow(last.line, run)
    } else {
      const { u0, u1, v0, v1 } = run
      lines.push({ angle: run.angle, line: { runs: [run], u0, u1, v0, v1 } })
    }
  }
  const blocks: SelectionBlock[] = []
  for (const { angle, line } of lines) {
    const last = blocks[blocks.length - 1]
    if (last && Math.abs(last.angle - angle) < SAME_ANGLE && continuesBlock(last, line)) {
      last.lines.push(line)
      grow(last, line)
    } else {
      const { u0, u1, v0, v1 } = line
      blocks.push({ angle, lines: [line], u0, u1, v0, v1 })
    }
  }
  return blocks
}

function outside(value: number, from: number, to: number): number {
  return Math.max(from - value, 0, value - to)
}

function distance(box: Box, u: number, v: number): number {
  return Math.hypot(outside(u, box.u0, box.u1), outside(v, box.v0, box.v1))
}

function nearest<T>(items: T[], measure: (item: T) => [number, number]): T {
  let best = items[0]
  let [bestA, bestB] = measure(best)
  for (const item of items) {
    const [a, b] = measure(item)
    if (a < bestA - 0.01 || (a < bestA + 0.01 && b < bestB)) {
      best = item
      bestA = a
      bestB = b
    }
  }
  return best
}

// In the gutter between two columns the nearest one is often the wrong one. A drag
// means the column it began in until the pointer is really inside another; a first
// press there means the column to its right, as people start just before a line.
function preference(block: SelectionBlock, u: number, from?: SelectionBlock): number {
  if (!from) return block.u1 < u ? COLUMN_LOYALTY : 1
  const sameColumn = Math.abs(block.angle - from.angle) < SAME_ANGLE && overlap(block.u0, block.u1, from.u0, from.u1) > 0
  return sameColumn ? 1 : COLUMN_LOYALTY
}

// The text nearest to a point of the page, or null on a page without any. `from`
// is the block the drag started in.
export function locateText(blocks: SelectionBlock[], x: number, y: number, from?: SelectionBlock): TextHit | null {
  if (blocks.length === 0) return null
  const block = nearest(blocks, (b) => {
    const { u, v } = toRunFrame(x, y, b.angle)
    // Blocks can overlap — labels inside a figure that text flows around. The
    // one with a line closest to the point wins.
    return [distance(b, u, v) * preference(b, u, from), Math.min(...b.lines.map((l) => distance(l, u, v)))]
  })
  const { u, v } = toRunFrame(x, y, block.angle)
  // Distance to the middle breaks the tie where tightly set lines overlap.
  const line = nearest(block.lines, (l) => [outside(v, l.v0, l.v1), Math.abs(v - (l.v0 + l.v1) / 2)])
  const run = nearest(line.runs, (r) => [outside(u, r.u0, r.u1), Math.abs(u - (r.u0 + r.u1) / 2)])
  return { block, line, run, u }
}

export interface TextSpot {
  index: number
  offset: number
}

// First and last position of the word at `spot`. A word may be spread over
// several runs, so it is looked up in the text of the whole line. `texts` holds
// every run of the page, blank ones included: they are the spaces.
export function wordAround(line: SelectionLine, texts: string[], spot: TextSpot): [TextSpot, TextSpot] {
  const indexes = line.runs.map((r) => r.index)
  const first = Math.min(...indexes)
  const last = Math.max(...indexes)
  const starts: number[] = []
  let text = ''
  for (let i = first; i <= last; i++) {
    starts.push(text.length)
    text += texts[i]
  }
  const at = Math.min(starts[spot.index - first] + spot.offset, text.length - 1)

  function spotAt(position: number, isEnd: boolean): TextSpot {
    let i = starts.length - 1
    // An end on the seam of two runs belongs to the first, a start to the second.
    while (i > 0 && (isEnd ? starts[i] >= position : starts[i] > position)) i--
    return { index: first + i, offset: position - starts[i] }
  }

  for (const s of new Intl.Segmenter(undefined, { granularity: 'word' }).segment(text)) {
    const end = s.index + s.segment.length
    if (at < end) return [spotAt(s.index, false), spotAt(end, true)]
  }
  return [spot, spot]
}
