import type { PDFDocumentProxy } from 'pdfjs-dist'
import { router } from '@/router'
import { ipcInvoke, nodePath, readFileAsArrayBuffer } from '@/utils/electron'
import { hideLoading, showLoading } from '@/composables/useLoading'
import { toast } from '@/composables/useToast'
import { describeError } from '@/utils/errors'
import { addRecent } from '@/composables/useRecents'
import { type Bookmark, usePdfStore } from '@/stores/pdf'
import { openPdfjsDocument, releasePdfjsDocument } from '@/composables/usePdfEngine'
import { resetEditHistory } from '@/composables/useEditHistory'
import { resetPageMetrics } from '@/composables/usePageMetrics'
import { normalizeRotation } from '@/utils/pdf'
import { confirmLeavingDocument } from '@/composables/useUnsavedChanges'
import { resetViewerScroll } from '@/composables/useViewerScroll'

interface OutlineNode {
  title: string
  dest: string | unknown[] | null
  items: OutlineNode[]
}

interface OpenDialogResult {
  canceled: boolean
  filePaths: string[]
}

export async function pickAndOpenPdf(): Promise<void> {
  const r = await ipcInvoke<OpenDialogResult>('dialog:open', {
    properties: ['openFile'],
    filters: [{ name: 'PDF', extensions: ['pdf'] }],
  })
  if (r.canceled || r.filePaths.length === 0) return
  await openPdfFromPath(r.filePaths[0])
}

export async function openPdfFromPath(filePath: string): Promise<void> {
  // Use the singleton router instance, not useRouter() — this function runs inside async
  // click handlers that fire after the component's setup() returns, so useRouter() would
  // see no active instance and return undefined.
  if (!(await confirmLeavingDocument())) return
  try {
    showLoading('Opening PDF…')
    const ab = await readFileAsArrayBuffer(filePath)
    await loadPdfBytes(ab, filePath)
    await router.push({ name: 'editor' })
    await addRecent(filePath)
  } catch (err) {
    console.error(err)
    const msg = describeError(err)
    toast(`Couldn't open ${basenameOf(filePath)}: ${msg}`, 'error', { sticky: true })
  } finally {
    hideLoading()
  }
}

export async function loadPdfBytes(arrayBuffer: ArrayBuffer, filePath: string | null): Promise<void> {
  const doc = await openPdfjsDocument(arrayBuffer)
  const store = usePdfStore()
  const previous = store.pdfjsDoc
  const rotations = await readPageRotations(doc)
  // Read before the store switches over, so the screen never shows the new
  // document with a half-filled bookmarks panel.
  const imported = await importBookmarksFromOutline(doc)
  store.resetForNewDocument(arrayBuffer, filePath, doc, doc.numPages, rotations)
  // The viewer's geometry caches are module singletons that outlive the editor
  // screen, so clear them here rather than relying on the screen remounting —
  // opening a document from within the editor never unmounts it.
  resetPageMetrics()
  resetViewerScroll()
  if (imported.length > 0) {
    store.bookmarks = imported
    store.sortBookmarks()
    store.normalizeBookmarkLevels()
  }
  resetEditHistory()
  if (previous) releasePdfjsDocument(previous)
}

// Known for every page before anything is laid out: a scan stored sideways with
// /Rotate has to be measured, drawn and saved with that rotation from the start.
async function readPageRotations(doc: PDFDocumentProxy): Promise<number[]> {
  return Promise.all(
    Array.from({ length: doc.numPages }, async (_, i) => {
      try {
        return normalizeRotation((await doc.getPage(i + 1)).rotate)
      } catch {
        return 0
      }
    }),
  )
}

async function importBookmarksFromOutline(doc: PDFDocumentProxy): Promise<Bookmark[]> {
  let outline: OutlineNode[] | null = null
  try {
    outline = (await doc.getOutline()) as OutlineNode[] | null
  } catch {
    return []
  }
  if (!outline || outline.length === 0) return []
  const out: Bookmark[] = []
  await walkOutline(doc, outline, 0, out)
  return out
}

async function walkOutline(
  doc: PDFDocumentProxy,
  items: OutlineNode[],
  level: number,
  out: Bookmark[],
): Promise<void> {
  for (const item of items) {
    const resolved = await resolveOutlineDestination(doc, item.dest)
    if (resolved) {
      out.push({
        title: item.title || 'Untitled',
        pageOriginalIdx: resolved.pageOriginalIdx,
        level,
        ...(resolved.x !== undefined && resolved.y !== undefined
          ? { x: resolved.x, y: resolved.y }
          : {}),
      })
    }
    if (Array.isArray(item.items) && item.items.length > 0) {
      await walkOutline(doc, item.items, level + 1, out)
    }
  }
}

async function resolveOutlineDestination(
  doc: PDFDocumentProxy,
  dest: OutlineNode['dest'],
): Promise<{ pageOriginalIdx: number; x?: number; y?: number } | null> {
  if (!dest) return null
  try {
    const arr = typeof dest === 'string' ? await doc.getDestination(dest) : dest
    if (!Array.isArray(arr) || arr.length === 0) return null
    const ref = arr[0]
    const pageOriginalIdx = await doc.getPageIndex(ref as Parameters<PDFDocumentProxy['getPageIndex']>[0])
    const fitMode = arr[1] as { name?: string } | null
    // /XYZ destinations carry an explicit (x, y) in PDF user space (bottom-left).
    // Flip Y to our top-left convention so gotoBookmark can scroll to it.
    if (
      fitMode?.name === 'XYZ' &&
      typeof arr[2] === 'number' &&
      typeof arr[3] === 'number'
    ) {
      const page = await doc.getPage(pageOriginalIdx + 1)
      // Relative to the visible box, which needn't start at the page's origin.
      const [left, , , top] = page.view
      return { pageOriginalIdx, x: Math.max(0, arr[2] - left), y: Math.max(0, top - arr[3]) }
    }
    return { pageOriginalIdx }
  } catch {
    return null
  }
}

export function basenameOf(filePath: string | null): string {
  if (!filePath) return 'untitled.pdf'
  return nodePath().basename(filePath)
}

export function dirnameOf(filePath: string): string {
  return nodePath().dirname(filePath)
}
