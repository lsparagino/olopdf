// Output PDF assembly: copy pages in current order, draw per-page + repeat text,
// hand-build the /Outlines tree (pdf-lib has no high-level outline API).

import { usePdfStore, type Bookmark, type TextAnnotation } from '@/stores/pdf'
import { hideLoading, showLoading } from '@/composables/useLoading'
import { toast } from '@/composables/useToast'
import { describeError } from '@/utils/errors'
import { hexToRgb01, normalizeRotation } from '@/utils/pdf'
import { userSpaceText, type PageBox } from '@/utils/annotationGeometry'
import { copyPagesInto } from '@/utils/pdfCopyPages'
import { createFontPicker } from '@/utils/pdfFonts'
import { markSaved } from '@/composables/useEditHistory'
import { commitEditor } from '@/composables/useTextOverlay'
import { fileExists, ipcInvoke, nodePath, writeFileBytes } from '@/utils/electron'
import { loadPdfDocument } from '@/utils/pdfEncryption'

const pdfLib = (window as unknown as { require: (m: string) => typeof import('pdf-lib') }).require(
  'pdf-lib',
)
const { PDFDocument, rgb, PDFName, PDFHexString, PDFArray, PDFNumber, degrees } = pdfLib

interface SaveDialogResult {
  canceled: boolean
  filePath?: string
}

interface OutlineItem {
  title: string
  pageIndex: number
  x?: number
  y?: number
  level: number
}

// Resolves true only when a file was written, so "save, then close" knows
// whether it may close.
export async function savePdf(): Promise<boolean> {
  const pdf = usePdfStore()
  if (!pdf.pdfBytes) return false
  // Text still being typed belongs in the file.
  commitEditor()
  try {
    const path = nodePath()
    const defaultPath = await suggestSavePath(pdf.filePath)
    const r = await ipcInvoke<SaveDialogResult>('dialog:save', {
      defaultPath,
      filters: [{ name: 'PDF', extensions: ['pdf'] }],
    })
    if (r.canceled || !r.filePath) return false

    showLoading('Saving PDF…')
    const { doc: srcDoc } = await loadPdfDocument(pdf.pdfBytes)
    const newDoc = await PDFDocument.create()

    const pickFont = createFontPicker(newDoc)

    // pageOrder counts the pages pdf.js showed. In a damaged file pdf.js
    // renders placeholders for pages pdf-lib can't reach, and copying one of
    // those indices would throw and lose the whole save.
    const pageOrder = pdf.pageOrder.filter((idx) => idx < srcDoc.getPageCount())
    const dropped = pdf.pageOrder.length - pageOrder.length
    if (dropped > 0) {
      toast(`${dropped} damaged ${dropped === 1 ? 'page' : 'pages'} couldn't be saved`, 'warn')
    }
    const copied = copyPagesInto(newDoc, srcDoc, pageOrder, { keepDocumentInfo: true })
    const origToNewIdx = new Map<number, number>()
    copied.forEach((p, i) => {
      origToNewIdx.set(pageOrder[i], i)
      p.setRotation(degrees(pdf.rotationFor(pageOrder[i])))
    })

    for (const a of pdf.textAnnotations) {
      const newIdx = origToNewIdx.get(a.pageOriginalIdx ?? -1)
      if (newIdx === undefined) continue
      await drawTextOnPage(newDoc.getPage(newIdx), a, false, pickFont)
    }
    if (pdf.repeatTexts.length > 0) {
      for (const page of copied) {
        for (const a of pdf.repeatTexts) await drawTextOnPage(page, a, true, pickFont)
      }
    }
    if (pdf.bookmarks.length > 0) {
      const items: OutlineItem[] = pdf.bookmarks
        .map((b: Bookmark) => ({
          title: b.title,
          pageIndex: origToNewIdx.get(b.pageOriginalIdx) as number,
          x: b.x,
          y: b.y,
          level: b.level,
        }))
        .filter((it) => it.pageIndex !== undefined)
      // Bookmarks pointing to deleted pages were filtered out; re-clamp levels so
      // the surviving list still has no gap (a level-2 with no level-1 ancestor).
      let prev = -1
      for (const it of items) {
        const max = prev + 1
        if (it.level > max) it.level = max
        if (it.level < 0) it.level = 0
        prev = it.level
      }
      addOutline(newDoc, items)
    }

    const out = await newDoc.save()
    await writeFileBytes(r.filePath, out)
    hideLoading()
    markSaved()
    toast(`Saved ${path.basename(r.filePath)}`, 'success')
    return true
  } catch (err) {
    console.error(err)
    hideLoading()
    const msg = describeError(err)
    toast(`Couldn't save the PDF: ${msg}`, 'error', { sticky: true })
    return false
  }
}

type AnyPdfDoc = Awaited<ReturnType<typeof PDFDocument.create>>
type AnyPdfPage = ReturnType<AnyPdfDoc['getPage']>
// Build a default save path that won't clobber an existing file. We never want
// the dialog to pre-fill with the source path, and we don't want a second save
// to silently overwrite the previous edited copy either — bump a counter until
// we find a free name.
async function suggestSavePath(sourcePath: string | null): Promise<string> {
  const path = nodePath()
  if (!sourcePath) return 'edited.pdf'
  const dir = path.dirname(sourcePath)
  const base = path.basename(sourcePath).replace(/\.pdf$/i, '')
  let candidate = path.join(dir, `${base}-edited.pdf`)
  let n = 2
  while (await fileExists(candidate)) {
    candidate = path.join(dir, `${base}-edited (${n}).pdf`)
    n++
  }
  return candidate
}

// The area pdf.js displays: the crop box, limited to the sheet. Everything the
// viewer stores is relative to its top-left corner.
function visibleBox(page: AnyPdfPage): PageBox {
  const media = page.getMediaBox()
  const crop = page.getCropBox()
  const x = Math.max(media.x, crop.x)
  const y = Math.max(media.y, crop.y)
  const width = Math.min(media.x + media.width, crop.x + crop.width) - x
  const height = Math.min(media.y + media.height, crop.y + crop.height) - y
  return width > 0 && height > 0 ? { x, y, width, height } : media
}

async function drawTextOnPage(
  page: AnyPdfPage,
  a: TextAnnotation,
  isRepeat: boolean,
  pickFont: ReturnType<typeof createFontPicker>,
): Promise<void> {
  const family = a.font || 'helvetica'
  const font = await pickFont(a.text, { font: family, bold: !!a.bold, italic: !!a.italic })
  const { r, g, b } = hexToRgb01(a.color)
  const color = rgb(r, g, b)
  const { lines, angle } = userSpaceText(
    a.text,
    family,
    a.size,
    a,
    isRepeat,
    normalizeRotation(page.getRotation().angle),
    visibleBox(page),
  )
  const rad = (angle * Math.PI) / 180
  for (const line of lines) {
    const text = line.text.replace(/\t/g, '    ')
    if (!text) continue
    page.drawText(text, { x: line.x, y: line.y, size: a.size, font, color, rotate: degrees(angle) })
    if (!a.underline) continue
    const drop = Math.max(1, a.size * 0.1)
    const start = { x: line.x + Math.sin(rad) * drop, y: line.y - Math.cos(rad) * drop }
    const width = font.widthOfTextAtSize(text, a.size)
    page.drawLine({
      start,
      end: { x: start.x + Math.cos(rad) * width, y: start.y + Math.sin(rad) * width },
      thickness: Math.max(0.5, a.size * 0.06),
      color,
    })
  }
}

// Build the PDF /Outlines tree from a flat list of items + levels. PDF's outline
// is a doubly-linked sibling list at each depth, with each non-leaf pointing at
// First/Last children. We walk the flat list maintaining a stack of "last item
// seen at each depth" to wire up Parent/First/Last/Prev/Next/Count refs.
function addOutline(pdfDoc: AnyPdfDoc, items: OutlineItem[]): void {
  if (items.length === 0) return
  const ctx = pdfDoc.context
  const outlinesRef = ctx.nextRef()
  const itemRefs = items.map(() => ctx.nextRef())

  // -1 means "child of /Outlines root"
  const parentIdx: number[] = items.map(() => -1)
  const childIndices: number[][] = items.map(() => [] as number[])
  const topLevel: number[] = []

  const stack: number[] = []
  items.forEach((it, i) => {
    stack.length = it.level
    if (it.level === 0 || stack[it.level - 1] === undefined) {
      topLevel.push(i)
    } else {
      const p = stack[it.level - 1]
      parentIdx[i] = p
      childIndices[p].push(i)
    }
    stack[it.level] = i
  })

  function descendantCount(i: number): number {
    let n = childIndices[i].length
    for (const c of childIndices[i]) n += descendantCount(c)
    return n
  }

  function destFor(it: OutlineItem) {
    const page = pdfDoc.getPage(it.pageIndex)
    const box = visibleBox(page)
    const dest = PDFArray.withContext(ctx)
    dest.push(page.ref)
    dest.push(PDFName.of('XYZ'))
    if (it.x !== undefined && it.y !== undefined) {
      dest.push(PDFNumber.of(box.x + it.x))
      dest.push(PDFNumber.of(box.y + box.height - it.y))
      dest.push(ctx.obj(null))
    } else {
      dest.push(ctx.obj(null))
      dest.push(ctx.obj(null))
      dest.push(ctx.obj(null))
    }
    return dest
  }

  items.forEach((it, i) => {
    const dict = ctx.obj({
      // Hex rather than a literal string: a literal breaks on an unbalanced
      // bracket and can't hold anything outside Latin-1.
      Title: PDFHexString.fromText(it.title),
      Parent: parentIdx[i] >= 0 ? itemRefs[parentIdx[i]] : outlinesRef,
      Dest: destFor(it),
    })
    const sibs = parentIdx[i] >= 0 ? childIndices[parentIdx[i]] : topLevel
    const pos = sibs.indexOf(i)
    if (pos > 0) dict.set(PDFName.of('Prev'), itemRefs[sibs[pos - 1]])
    if (pos >= 0 && pos < sibs.length - 1) {
      dict.set(PDFName.of('Next'), itemRefs[sibs[pos + 1]])
    }
    const kids = childIndices[i]
    if (kids.length > 0) {
      dict.set(PDFName.of('First'), itemRefs[kids[0]])
      dict.set(PDFName.of('Last'), itemRefs[kids[kids.length - 1]])
      // Positive count = open by default so all descendants render expanded.
      dict.set(PDFName.of('Count'), PDFNumber.of(descendantCount(i)))
    }
    ctx.assign(itemRefs[i], dict)
  })

  ctx.assign(
    outlinesRef,
    ctx.obj({
      Type: PDFName.of('Outlines'),
      First: itemRefs[topLevel[0]],
      Last: itemRefs[topLevel[topLevel.length - 1]],
      Count: items.length,
    }),
  )
  pdfDoc.catalog.set(PDFName.of('Outlines'), outlinesRef)
  pdfDoc.catalog.set(PDFName.of('PageMode'), PDFName.of('UseOutlines'))
}
