import { describe, expect, it } from 'vitest'
import { buildPageIndex, findMatches, normalizeQuery } from '@/utils/textSearch'

function search(runs: Array<{ str: string; hasEOL?: boolean }>, query: string) {
  return findMatches(buildPageIndex(runs), normalizeQuery(query))
}

describe('findMatches', () => {
  it('finds a word the PDF stores in two runs', () => {
    expect(search([{ str: 'Cont' }, { str: 'inuous' }], 'continuous')).toEqual([
      [
        { itemIdx: 0, start: 0, end: 4 },
        { itemIdx: 1, start: 0, end: 6 },
      ],
    ])
  })

  it('finds a phrase that continues on the next line', () => {
    expect(search([{ str: 'the end', hasEOL: true }, { str: 'of it' }], 'end of')).toEqual([
      [
        { itemIdx: 0, start: 4, end: 7 },
        { itemIdx: 1, start: 0, end: 2 },
      ],
    ])
  })

  it('matches whatever the case, spacing or accent encoding', () => {
    expect(search([{ str: 'Una  CITTA\u0300 vera' }], '  una citt\u00e0 ')).toHaveLength(1)
  })

  it('counts every hit, and none for an empty query', () => {
    expect(search([{ str: 'aaa a a' }], 'a')).toHaveLength(5)
    expect(search([{ str: 'aaa' }], '   ')).toEqual([])
  })
})
