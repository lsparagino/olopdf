// Find in document. Builds a text index per page the first time it's needed and
// highlights hits with the CSS Custom Highlight API, which marks the matched
// characters themselves — a text run is often a whole line, so marking elements
// would light up the line instead of the word.
//
// The index is keyed on pageOriginalIdx, so it survives reordering and deleting.

import { computed, ref, watch } from 'vue'
import { usePdfStore } from '@/stores/pdf'
import { useEditorRefs } from '@/composables/useEditorRefs'
import { pageElsAt, renderedPageEls } from '@/composables/usePageElements'
import { waitForPage } from '@/composables/usePdfRenderer'
import { gotoPage } from '@/composables/usePageActions'
import {
  buildPageIndex,
  findMatches,
  normalizeQuery,
  type MatchSegment,
  type PageTextIndex,
  type SearchableItem,
} from '@/utils/textSearch'

export interface SearchMatch {
  pageOriginalIdx: number
  segments: MatchSegment[]
}

interface PdfPageLike {
  getTextContent(): Promise<{ items: SearchableItem[] }>
}

const HIT = 'search-hit'
const CURRENT = 'search-current'

const query = ref('')
const matches = ref<SearchMatch[]>([])
const currentMatchIdx = ref(-1)
const visible = ref(false)
const isSearching = ref(false)
// Bumped on every request to open, so an already open bar can take focus again.
const focusRequests = ref(0)
const cache = new Map<number, PageTextIndex>()
// Typing starts a new search per keystroke; only the latest may publish results.
let searchRun = 0

const matchCount = computed(() => matches.value.length)

let watchersInstalled = false

function installWatchers(): void {
  if (watchersInstalled) return
  watchersInstalled = true
  const pdf = usePdfStore()
  watch(
    () => pdf.documentId,
    () => {
      cache.clear()
      closeSearch()
    },
  )
  watch(
    () => pdf.pageOrder.join(),
    () => {
      if (visible.value && query.value) void refreshMatches()
    },
  )
}

async function getPageIndex(pageOriginalIdx: number): Promise<PageTextIndex> {
  const cached = cache.get(pageOriginalIdx)
  if (cached) return cached
  const pdf = usePdfStore()
  const doc = pdf.pdfjsDoc
  if (!doc) return buildPageIndex([])
  let index: PageTextIndex
  try {
    const page = (await doc.getPage(pageOriginalIdx + 1)) as PdfPageLike
    index = buildPageIndex((await page.getTextContent()).items)
  } catch {
    // One unreadable page shouldn't end the search for the rest.
    index = buildPageIndex([])
  }
  if (pdf.pdfjsDoc === doc) cache.set(pageOriginalIdx, index)
  return index
}

// Null when a newer search took over while this one was reading pages.
async function collectMatches(q: string, run: number): Promise<SearchMatch[] | null> {
  const found: SearchMatch[] = []
  for (const origIdx of [...usePdfStore().pageOrder]) {
    const index = await getPageIndex(origIdx)
    if (run !== searchRun) return null
    for (const segments of findMatches(index, q)) found.push({ pageOriginalIdx: origIdx, segments })
  }
  return found
}

export async function runSearch(q: string): Promise<void> {
  installWatchers()
  query.value = q
  const run = ++searchRun
  const normalized = normalizeQuery(q)
  if (!normalized) {
    matches.value = []
    currentMatchIdx.value = -1
    isSearching.value = false
    applyHighlights()
    return
  }
  isSearching.value = true
  const found = await collectMatches(normalized, run)
  if (!found) return
  matches.value = found
  isSearching.value = false
  currentMatchIdx.value = firstMatchFromCurrentPage(found)
  applyHighlights()
  if (currentMatchIdx.value >= 0) await scrollToCurrentMatch()
}

// Start from where the reader is, not from page 1.
function firstMatchFromCurrentPage(found: SearchMatch[]): number {
  if (found.length === 0) return -1
  const pdf = usePdfStore()
  const ahead = found.findIndex((m) => pdf.pageOrder.indexOf(m.pageOriginalIdx) >= pdf.currentPage)
  return ahead >= 0 ? ahead : 0
}

// After pages were deleted or moved: same query, no scrolling.
async function refreshMatches(): Promise<void> {
  const run = ++searchRun
  const found = await collectMatches(normalizeQuery(query.value), run)
  if (!found) return
  isSearching.value = false
  const current = matches.value[currentMatchIdx.value]
  matches.value = found
  const same = current
    ? found.findIndex(
        (m) =>
          m.pageOriginalIdx === current.pageOriginalIdx &&
          m.segments[0].itemIdx === current.segments[0].itemIdx &&
          m.segments[0].start === current.segments[0].start,
      )
    : -1
  currentMatchIdx.value = same >= 0 ? same : Math.min(Math.max(currentMatchIdx.value, 0), found.length - 1)
  applyHighlights()
}

function rangesFor(match: SearchMatch, spans: NodeListOf<HTMLSpanElement>): Range[] {
  const ranges: Range[] = []
  for (const seg of match.segments) {
    const node = spans[seg.itemIdx]?.firstChild
    if (!node || node.nodeType !== Node.TEXT_NODE) continue
    const length = (node as Text).length
    const range = document.createRange()
    range.setStart(node, Math.min(seg.start, length))
    range.setEnd(node, Math.min(seg.end, length))
    ranges.push(range)
  }
  return ranges
}

function spansOf(textLayer: HTMLElement): NodeListOf<HTMLSpanElement> {
  return textLayer.querySelectorAll<HTMLSpanElement>(':scope > span')
}

// Marks the hits on every painted page. Pages outside the render window have no
// text yet; the page-rendered handler calls back in here when they get some.
export function applyHighlights(): void {
  const hits: Range[] = []
  const current: Range[] = []
  if (matches.value.length > 0) {
    for (const els of renderedPageEls()) {
      const spans = spansOf(els.textLayer)
      matches.value.forEach((match, i) => {
        if (match.pageOriginalIdx !== els.origIdx) return
        ;(i === currentMatchIdx.value ? current : hits).push(...rangesFor(match, spans))
      })
    }
  }
  CSS.highlights.set(HIT, new Highlight(...hits))
  const currentHighlight = new Highlight(...current)
  currentHighlight.priority = 1
  CSS.highlights.set(CURRENT, currentHighlight)
}

async function scrollToCurrentMatch(): Promise<void> {
  const match = matches.value[currentMatchIdx.value]
  if (!match) return
  const pdf = usePdfStore()
  const ui = pdf.pageOrder.indexOf(match.pageOriginalIdx)
  if (ui < 0) return
  // Instant for the coarse jump: Chromium scales a smooth scroll's duration with
  // distance, so jumping from page 1 to page 300 smoothly would still be in
  // flight when the measured correction below starts and the two would fight.
  await gotoPage(ui, 'auto')
  // The hit's text only exists once that page has actually been painted.
  await waitForPage(ui)
  if (match !== matches.value[currentMatchIdx.value]) return
  applyHighlights()
  const els = pageElsAt(ui)
  const wrap = useEditorRefs().canvasWrap.value
  if (!els || !wrap) return
  const [range] = rangesFor(match, spansOf(els.textLayer))
  if (!range) return
  const hit = range.getBoundingClientRect()
  const view = wrap.getBoundingClientRect()
  wrap.scrollTo({
    top: Math.max(0, wrap.scrollTop + (hit.top - view.top) - wrap.clientHeight / 2 + hit.height / 2),
    left: Math.max(0, wrap.scrollLeft + (hit.left - view.left) - wrap.clientWidth / 2 + hit.width / 2),
    behavior: 'smooth',
  })
}

async function stepMatch(delta: 1 | -1): Promise<void> {
  const total = matches.value.length
  if (total === 0) return
  currentMatchIdx.value = (currentMatchIdx.value + delta + total) % total
  await scrollToCurrentMatch()
}

export async function nextMatch(): Promise<void> {
  await stepMatch(1)
}

export async function prevMatch(): Promise<void> {
  await stepMatch(-1)
}

export function openSearch(): void {
  installWatchers()
  // The search bar and its hits live on the page view.
  usePdfStore().toggleGridMode(false)
  visible.value = true
  focusRequests.value++
}

export function closeSearch(): void {
  searchRun++
  visible.value = false
  isSearching.value = false
  matches.value = []
  currentMatchIdx.value = -1
  query.value = ''
  applyHighlights()
}

export function useTextSearch() {
  return { query, matches, matchCount, currentMatchIdx, visible, isSearching, focusRequests }
}
