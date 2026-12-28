// Text matching for find-in-document. Pure, so the awkward part — a phrase that
// the PDF stores as several separate runs — can be tested without a document.

export interface SearchableItem {
  str: string
  hasEOL?: boolean
}

// A stretch of one text run that belongs to a match, as offsets into its string.
export interface MatchSegment {
  itemIdx: number
  start: number
  end: number
}

export interface PageTextIndex {
  text: string
  // For every character of `text`: the run and offset it came from. -1 marks a
  // space that stands for a line break and has no character in any run.
  items: Int32Array
  offsets: Int32Array
}

export function normalizeQuery(query: string): string {
  return query.normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim()
}

// Runs are joined as they are: a PDF may split a word anywhere ("Inter" +
// "national"), and pdf.js already emits a space run wherever there is a visible
// gap. Only a line break needs a space of its own.
export function buildPageIndex(runs: SearchableItem[]): PageTextIndex {
  let text = ''
  const items: number[] = []
  const offsets: number[] = []

  function push(chars: string, itemIdx: number, offset: number): void {
    // Lower-casing can yield more than one code unit ('İ'), so the mapping is
    // recorded per output character rather than assumed one-to-one.
    for (const ch of chars) {
      const isSpace = /\s/.test(ch)
      if (isSpace && (text === '' || text.endsWith(' '))) continue
      const unit = isSpace ? ' ' : ch
      text += unit
      for (let i = 0; i < unit.length; i++) {
        items.push(itemIdx)
        offsets.push(offset)
      }
    }
  }

  runs.forEach((run, itemIdx) => {
    const str = run.str ?? ''
    for (let i = 0; i < str.length; ) {
      const ch = String.fromCodePoint(str.codePointAt(i) as number)
      // Combining accents follow their letter in some PDFs; compose them so
      // "é" typed on a keyboard finds "e" + accent.
      let end = i + ch.length
      while (end < str.length && /\p{M}/u.test(str[end])) end++
      push(str.slice(i, end).normalize('NFC').toLowerCase(), itemIdx, i)
      i = end
    }
    if (run.hasEOL) push(' ', -1, 0)
  })
  return { text, items: Int32Array.from(items), offsets: Int32Array.from(offsets) }
}

export function findMatches(index: PageTextIndex, normalizedQuery: string): MatchSegment[][] {
  if (!normalizedQuery) return []
  const out: MatchSegment[][] = []
  let from = 0
  while (true) {
    const at = index.text.indexOf(normalizedQuery, from)
    if (at < 0) return out
    const segments: MatchSegment[] = []
    for (let i = at; i < at + normalizedQuery.length; i++) {
      const itemIdx = index.items[i]
      if (itemIdx < 0) continue
      const offset = index.offsets[i]
      const last = segments[segments.length - 1]
      if (last?.itemIdx === itemIdx) last.end = offset + 1
      else segments.push({ itemIdx, start: offset, end: offset + 1 })
    }
    if (segments.length > 0) out.push(segments)
    from = at + normalizedQuery.length
  }
}
