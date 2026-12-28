import { describe, expect, it } from 'vitest'
import { buildBlocks, locateText, makeRun, wordAround, type SelectionBlock } from '@/utils/textSelection'

interface Placed {
  str: string
  left: number
  top: number
  width?: number
  angle?: number
}

const HEIGHT = 10

function layout(items: Placed[]): { blocks: SelectionBlock[]; texts: string[] } {
  const runs = items.map((it, i) => makeRun(i, it.str, it.left, it.top, it.width ?? it.str.length * 5, HEIGHT, it.angle ?? 0))
  return { blocks: buildBlocks(runs.filter((r) => r.str.trim())), texts: items.map((i) => i.str) }
}

// Two columns of 200, 20 apart; the left one ends in a short line.
const COLUMNS: Placed[] = [
  { str: 'left one', left: 0, top: 0, width: 200 },
  { str: 'left two', left: 0, top: 15, width: 200 },
  { str: 'end', left: 0, top: 30, width: 30 },
  { str: 'right one', left: 220, top: 0, width: 200 },
  { str: 'right two', left: 220, top: 15, width: 200 },
  { str: 'right three', left: 220, top: 30, width: 200 },
]

describe('locateText', () => {
  const { blocks } = layout(COLUMNS)
  function at(x: number, y: number, from?: SelectionBlock): string | undefined {
    return locateText(blocks, x, y, from)?.run.str
  }

  it('reads columns as separate blocks', () => {
    expect(blocks.map((b) => b.lines.length)).toEqual([3, 3])
  })

  it('takes the nearest line between two lines, never the end of the page', () => {
    expect(at(50, 12)).toBe('left one')
    expect(at(50, 13.5)).toBe('left two')
  })

  it('stays in the column beyond the end of a short line', () => {
    expect(at(190, 35)).toBe('end')
  })

  it('keeps a drag in its column across the gutter, until the pointer enters the other', () => {
    expect(at(214, 5, blocks[0])).toBe('left one')
    expect(at(225, 5, blocks[0])).toBe('right one')
  })

  it('starts in the column to the right when pressing in the gutter', () => {
    expect(at(207, 20)).toBe('right two')
  })

  it('works along text that runs up the page', () => {
    const turned = layout([{ str: 'sideways', left: 100, top: 200, width: 80, angle: -Math.PI / 2 }])
    const hit = locateText(turned.blocks, 105, 160)
    expect(hit?.run.str).toBe('sideways')
    expect((hit?.u ?? 0) - (hit?.run.u0 ?? 0)).toBeCloseTo(40)
  })

  it('has nothing to offer on a page without text', () => {
    expect(locateText([], 10, 10)).toBeNull()
  })
})

describe('buildBlocks', () => {
  it('keeps words and superscripts of a line together, and table cells apart', () => {
    const { blocks } = layout([
      { str: 'mc', left: 0, top: 0 },
      { str: '2', left: 10, top: -4 },
      { str: 'next', left: 20, top: 0 },
      { str: 'cell', left: 120, top: 0 },
    ])
    expect(blocks.map((b) => b.lines.map((l) => l.runs.map((r) => r.str)))).toEqual([[['mc', '2', 'next']], [['cell']]])
  })
})

describe('wordAround', () => {
  it('finds a word spread over two runs', () => {
    const { blocks, texts } = layout([
      { str: 'an Inter', left: 0, top: 0 },
      { str: 'national', left: 40, top: 0 },
      { str: ' ', left: 80, top: 0 },
      { str: 'rule', left: 85, top: 0 },
    ])
    const line = blocks[0].lines[0]
    expect(wordAround(line, texts, { index: 1, offset: 3 })).toEqual([
      { index: 0, offset: 3 },
      { index: 1, offset: 8 },
    ])
    expect(wordAround(line, texts, { index: 3, offset: 4 })).toEqual([
      { index: 3, offset: 0 },
      { index: 3, offset: 4 },
    ])
  })
})
