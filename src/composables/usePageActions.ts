import { nextTick } from 'vue'
import { usePdfStore } from '@/stores/pdf'
import { invalidatePage, measurePage } from '@/composables/usePageMetrics'
import { scrollToPage, setFitAnchor } from '@/composables/useViewerScroll'
import { offerUndo, recordEdit } from '@/composables/useEditHistory'
import { commitEditor } from '@/composables/useTextOverlay'
import { toast } from '@/composables/useToast'

// "Go to page" is a scroll in the continuous flow, not a re-render. nextTick lets
// the row heights settle first when the call follows a structural change.
export async function gotoPage(
  uiIdx: number,
  behavior: ScrollBehavior = 'smooth',
): Promise<void> {
  const pdf = usePdfStore()
  if (uiIdx < 0 || uiIdx >= pdf.pageOrder.length) return
  pdf.setCurrentPage(uiIdx)
  await nextTick()
  scrollToPage(uiIdx, behavior)
}

export async function deletePage(uiIdx: number): Promise<void> {
  const pdf = usePdfStore()
  commitEditor()
  if (!pdf.deletePageAt(uiIdx)) {
    toast("A PDF needs at least one page, so this one can't be deleted", 'warn')
    return
  }
  recordEdit()
  await nextTick()
  scrollToPage(pdf.currentPage, 'auto')
  offerUndo(`Page ${uiIdx + 1} deleted`)
}

export async function movePage(src: number, dest: number): Promise<void> {
  const pdf = usePdfStore()
  commitEditor()
  pdf.movePageOrder(src, dest)
  recordEdit()
  await nextTick()
  scrollToPage(pdf.currentPage, 'auto')
}

export async function rotatePage(uiIdx: number, dir: 'cw' | 'ccw'): Promise<void> {
  const pdf = usePdfStore()
  commitEditor()
  const origIdx = pdf.pageOrder[uiIdx]
  const next = pdf.rotatePage(uiIdx, dir)
  if (next === null) return
  recordEdit()
  // The page box swaps for 90/270, so its cached measurement is stale — remeasure
  // before the flow relays out, otherwise the row briefly keeps the old height.
  invalidatePage(origIdx)
  await measurePage(origIdx, next)
  // Rotating swaps the page's aspect ratio, so re-point the fit modes at it —
  // rotating a page to read it and having the zoom ignore it is the wrong answer.
  setFitAnchor(uiIdx)
  await nextTick()
  scrollToPage(uiIdx, 'auto')
}
