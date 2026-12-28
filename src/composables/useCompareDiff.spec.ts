import { describe, expect, it, vi } from 'vitest'

vi.stubGlobal('window', { require: () => ({ Util: { transform: (_: number[], m: number[]) => m } }) })
const { diffPageText } = await import('@/composables/useCompareDiff')
type Page = Parameters<typeof diffPageText>[0]

function page(...lines: string[]): Page {
  const items = lines.map((str, i) => ({ str, width: str.length * 5, height: 10, transform: [10, 0, 0, 10, 20, 700 - i * 20] }))
  return {
    getViewport: ({ scale }: { scale: number }) => ({ width: 600 * scale, height: 800 * scale, transform: [1, 0, 0, 1, 0, 0] }),
    getTextContent: async () => ({ items }),
  } as unknown as Page
}

describe('diffPageText', () => {
  it('pairs a rewritten line as one change', async () => {
    const diff = await diffPageText(page('Rent', '900 euro'), page('Rent', '950 euro'))
    expect(diff.groups.map((g) => [g.kind, g.leftText, g.rightText])).toEqual([['changed', '900 euro', '950 euro']])
  })

  it('reports a page that only one file has, even without any text on it', async () => {
    const diff = await diffPageText(null, page())
    expect(diff.changed).toBe(true)
    expect(diff.groups).toHaveLength(1)
    expect(diff.hasText).toBe(false)
  })

  it('tells "no text at all" apart from "no differences"', async () => {
    expect(await diffPageText(page(), page())).toMatchObject({ changed: false, hasText: false })
    expect(await diffPageText(page('same'), page('same'))).toMatchObject({ changed: false, hasText: true })
  })
})
