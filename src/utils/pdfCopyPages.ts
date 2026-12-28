// Copies pages between documents without the two problems pdf-lib's own
// copyPages() has:
//
//   * A link's destination names its target *page object*. copyPages() follows
//     that reference and copies the target a second time as an orphan: the link
//     then points at a page that isn't in the document, and — worse — a page the
//     user deleted stays in the saved file, readable by anyone who looks.
//   * Form fields live in the document's /AcroForm, not on the page, so a copied
//     form loses every field and can't be filled in any more.
//
// Both come down to telling the copier up front what each source page becomes.

import type {
  PDFDict as PdfDict,
  PDFDocument as PdfDocument,
  PDFObject,
  PDFPage as PdfPage,
  PDFRef as PdfRef,
} from 'pdf-lib'

const pdfLib = (window as unknown as { require: (m: string) => typeof import('pdf-lib') }).require(
  'pdf-lib',
)
const { PDFArray, PDFDict, PDFHexString, PDFName, PDFNull, PDFObjectCopier, PDFPage, PDFRef, PDFString } = pdfLib

type Copier = ReturnType<typeof PDFObjectCopier.for>

const MAX_TREE_DEPTH = 64

export interface CopyPagesOptions {
  // Also carry over what the document says about itself (layers, language,
  // attachments, title/author). For output that is still "the same document";
  // a merge of several files has no single answer to any of these.
  keepDocumentInfo?: boolean
}

export function copyPagesInto(
  dest: PdfDocument,
  src: PdfDocument,
  order: number[],
  { keepDocumentInfo = false }: CopyPagesOptions = {},
): PdfPage[] {
  const srcPages = src.getPages()
  const copier = PDFObjectCopier.for(src.context, dest.context)
  // Private in the typings. pdf-lib is frozen at 1.17.1 and the spec fails if it moves.
  const mapped = (copier as unknown as { traversedObjects?: Map<PDFObject, PDFObject> }).traversedObjects
  if (!(mapped instanceof Map)) throw new Error('pdf-lib object copier changed shape')

  const kept = new Set(order)
  const keptWidgets = new Set<PdfRef>()
  srcPages.forEach((page, idx) => {
    if (kept.has(idx)) return
    mapped.set(page.ref, PDFNull)
    for (const annot of annotationRefs(page)) mapped.set(annot, PDFNull)
  })
  for (const idx of order) {
    const page = srcPages[idx]
    // Seeded for every kept page before any is copied: links point both ways.
    mapped.set(page.ref, dest.context.nextRef())
    // An annotation listed on two pages must survive if either page does.
    for (const annot of annotationRefs(page)) {
      if (mapped.get(annot) === PDFNull) mapped.delete(annot)
      keptWidgets.add(annot)
    }
  }

  // Before any page is copied: a widget pulls in its whole field through /Parent,
  // values on deleted pages included, unless those are already ruled out.
  const fields = selectFields(src, keptWidgets, mapped)
  inlineNamedDestinations(src, order.map((idx) => srcPages[idx]))

  const copied = order.map((idx) => {
    const page = srcPages[idx]
    const ref = mapped.get(page.ref) as PdfRef
    const leaf = copier.copy(page.node)
    dest.context.assign(ref, leaf)
    return dest.addPage(PDFPage.of(leaf, ref, dest))
  })

  if (fields.length > 0) copyForm(dest, src, copier, fields)
  if (keepDocumentInfo) copyDocumentInfo(dest, src, copier)
  return copied
}

function annotationRefs(page: PdfPage): PdfRef[] {
  const annots = tryLookup(() => page.node.lookup(PDFName.of('Annots')))
  if (!(annots instanceof PDFArray)) return []
  return annots.asArray().filter((a): a is PdfRef => a instanceof PDFRef)
}

// Damaged files hold references to nothing, or to the wrong type; whatever hangs
// off them is lost either way and must not take the save down with it.
function tryLookup<T>(read: () => T): T | undefined {
  try {
    return read()
  } catch {
    return undefined
  }
}

// ---- Links to named destinations ------------------------------------------

// Names resolve through the source catalog, which isn't copied, so a link that
// uses one is rewritten to hold the destination itself.
function inlineNamedDestinations(src: PdfDocument, pages: PdfPage[]): void {
  let names: Map<string, PDFObject> | null = null
  function resolve(name: PDFObject | undefined): PDFObject | null {
    const key = destinationName(name)
    if (key === null) return null
    names ??= readNamedDestinations(src)
    const target = names.get(key)
    if (target instanceof PDFDict) return target.get(PDFName.of('D')) ?? null
    return target ?? null
  }

  for (const page of pages) {
    const annots = tryLookup(() => page.node.lookup(PDFName.of('Annots')))
    if (!(annots instanceof PDFArray)) continue
    for (let i = 0; i < annots.size(); i++) {
      const annot = tryLookup(() => annots.lookup(i))
      if (!(annot instanceof PDFDict)) continue
      const direct = resolve(tryLookup(() => annot.lookup(PDFName.of('Dest'))))
      if (direct) annot.set(PDFName.of('Dest'), direct)
      const action = tryLookup(() => annot.lookup(PDFName.of('A')))
      if (!(action instanceof PDFDict) || action.get(PDFName.of('S')) !== PDFName.of('GoTo')) continue
      const viaAction = resolve(tryLookup(() => action.lookup(PDFName.of('D'))))
      if (viaAction) action.set(PDFName.of('D'), viaAction)
    }
  }
}

function destinationName(obj: PDFObject | undefined): string | null {
  if (obj instanceof PDFName || obj instanceof PDFString || obj instanceof PDFHexString) return obj.decodeText()
  return null
}

function readNamedDestinations(src: PdfDocument): Map<string, PDFObject> {
  const out = new Map<string, PDFObject>()
  const legacy = tryLookup(() => src.catalog.lookup(PDFName.of('Dests')))
  if (legacy instanceof PDFDict) {
    for (const [key] of legacy.entries()) {
      const value = tryLookup(() => legacy.lookup(key))
      if (value) out.set(key.decodeText(), value)
    }
  }
  const names = tryLookup(() => src.catalog.lookup(PDFName.of('Names')))
  if (names instanceof PDFDict) walkNameTree(tryLookup(() => names.lookup(PDFName.of('Dests'))), out, 0)
  return out
}

function walkNameTree(node: PDFObject | undefined, out: Map<string, PDFObject>, depth: number): void {
  if (!(node instanceof PDFDict) || depth > MAX_TREE_DEPTH) return
  const pairs = tryLookup(() => node.lookup(PDFName.of('Names')))
  if (pairs instanceof PDFArray) {
    for (let i = 0; i + 1 < pairs.size(); i += 2) {
      const key = destinationName(tryLookup(() => pairs.lookup(i)))
      const value = tryLookup(() => pairs.lookup(i + 1))
      if (key !== null && value) out.set(key, value)
    }
  }
  const kids = tryLookup(() => node.lookup(PDFName.of('Kids')))
  if (kids instanceof PDFArray) {
    for (let i = 0; i < kids.size(); i++) walkNameTree(tryLookup(() => kids.lookup(i)), out, depth + 1)
  }
}

// ---- Forms -----------------------------------------------------------------

function selectFields(
  src: PdfDocument,
  keptWidgets: Set<PdfRef>,
  mapped: Map<PDFObject, PDFObject>,
): PdfRef[] {
  const form = tryLookup(() => src.catalog.lookup(PDFName.of('AcroForm')))
  if (!(form instanceof PDFDict)) return []
  const fields = tryLookup(() => form.lookup(PDFName.of('Fields')))
  if (!(fields instanceof PDFArray)) return []
  return fields
    .asArray()
    .filter((f): f is PdfRef => f instanceof PDFRef && fieldSurvives(src, f, keptWidgets, mapped, 0))
}

function copyForm(dest: PdfDocument, src: PdfDocument, copier: Copier, srcFields: PdfRef[]): void {
  const srcForm = src.catalog.lookup(PDFName.of('AcroForm'), PDFDict)
  const fields = srcFields
    .map((field) => copier.copy(field) as PDFObject)
    .filter((ref): ref is PdfRef => ref instanceof PDFRef)
  for (const ref of fields) dropDeletedKids(dest, ref, 0)

  let form = tryLookup(() => dest.catalog.lookup(PDFName.of('AcroForm')))
  if (!(form instanceof PDFDict)) {
    form = dest.context.obj({ Fields: [] })
    dest.catalog.set(PDFName.of('AcroForm'), dest.context.register(form))
    for (const key of ['DR', 'DA', 'Q', 'NeedAppearances']) {
      const value = srcForm.get(PDFName.of(key))
      if (value) (form as PdfDict).set(PDFName.of(key), copier.copy(value))
    }
  } else {
    addMissingFonts(dest, form as PdfDict, copier, srcForm)
  }
  const destFields = (form as PdfDict).lookup(PDFName.of('Fields'), PDFArray)
  const taken = new Set(destFields.asArray().map((f) => fieldName(dest, f)))
  for (const ref of fields) {
    // Two merged files may both have a "Name" field. Readers treat equal names
    // as one field, so typing in one would overwrite the other.
    renameIfTaken(dest, ref, taken)
    destFields.push(ref)
  }
}

// A field is kept when one of its widgets sits on a kept page. Signatures are
// left out: they cover the original bytes, so in an edited copy they could only
// ever report the document as tampered with. Their appearance stays on the page.
function fieldSurvives(
  src: PdfDocument,
  ref: PdfRef,
  keptWidgets: Set<PdfRef>,
  mapped: Map<PDFObject, PDFObject>,
  depth: number,
): boolean {
  const field = tryLookup(() => src.context.lookup(ref))
  if (!(field instanceof PDFDict) || depth > MAX_TREE_DEPTH) return false
  if (field.get(PDFName.of('FT')) === PDFName.of('Sig')) return false
  let survives = keptWidgets.has(ref)
  const kids = tryLookup(() => field.lookup(PDFName.of('Kids')))
  if (kids instanceof PDFArray) {
    for (const kid of kids.asArray()) {
      // No early exit: every field that doesn't survive has to be ruled out.
      if (kid instanceof PDFRef && fieldSurvives(src, kid, keptWidgets, mapped, depth + 1)) survives = true
    }
  }
  if (!survives) mapped.set(ref, PDFNull)
  return survives
}

function dropDeletedKids(dest: PdfDocument, ref: PdfRef, depth: number): void {
  const field = dest.context.lookup(ref)
  if (!(field instanceof PDFDict) || depth > MAX_TREE_DEPTH) return
  const kids = field.lookup(PDFName.of('Kids'))
  if (!(kids instanceof PDFArray)) return
  for (let i = kids.size() - 1; i >= 0; i--) {
    const kid = kids.get(i)
    if (kid instanceof PDFRef) dropDeletedKids(dest, kid, depth + 1)
    else if (kid === PDFNull) kids.remove(i)
  }
}

function fieldName(doc: PdfDocument, ref: PDFObject): string {
  const field = ref instanceof PDFRef ? doc.context.lookup(ref) : ref
  if (!(field instanceof PDFDict)) return ''
  return destinationName(field.lookup(PDFName.of('T'))) ?? ''
}

function renameIfTaken(doc: PdfDocument, ref: PdfRef, taken: Set<string>): void {
  const name = fieldName(doc, ref)
  let next = name
  for (let n = 2; taken.has(next); n++) next = `${name}_${n}`
  taken.add(next)
  if (next === name) return
  const field = doc.context.lookup(ref)
  if (field instanceof PDFDict) field.set(PDFName.of('T'), PDFHexString.fromText(next))
}

function addMissingFonts(dest: PdfDocument, form: PdfDict, copier: Copier, srcForm: PdfDict): void {
  const srcFonts = tryLookup(() => (srcForm.lookup(PDFName.of('DR')) as PdfDict).lookup(PDFName.of('Font')))
  if (!(srcFonts instanceof PDFDict)) return
  let resources = tryLookup(() => form.lookup(PDFName.of('DR')))
  if (!(resources instanceof PDFDict)) {
    resources = dest.context.obj({})
    form.set(PDFName.of('DR'), resources)
  }
  let fonts = tryLookup(() => (resources as PdfDict).lookup(PDFName.of('Font')))
  if (!(fonts instanceof PDFDict)) {
    fonts = dest.context.obj({})
    ;(resources as PdfDict).set(PDFName.of('Font'), fonts)
  }
  for (const [key, value] of srcFonts.entries()) {
    if (!(fonts as PdfDict).has(key)) (fonts as PdfDict).set(key, copier.copy(value))
  }
}

// ---- Document-level information -------------------------------------------

function copyDocumentInfo(dest: PdfDocument, src: PdfDocument, copier: Copier): void {
  for (const key of ['OCProperties', 'Lang', 'ViewerPreferences']) {
    const value = src.catalog.get(PDFName.of(key))
    if (value) dest.catalog.set(PDFName.of(key), copier.copy(value))
  }
  const names = tryLookup(() => src.catalog.lookup(PDFName.of('Names')))
  const attachments = names instanceof PDFDict ? names.get(PDFName.of('EmbeddedFiles')) : undefined
  if (attachments) {
    const destNames = dest.context.obj({})
    destNames.set(PDFName.of('EmbeddedFiles'), copier.copy(attachments))
    dest.catalog.set(PDFName.of('Names'), destNames)
  }

  const info = tryLookup(() => src.context.lookup(src.context.trailerInfo.Info))
  if (!(info instanceof PDFDict)) return
  const copy = copier.copy(info)
  dest.context.trailerInfo.Info = dest.context.register(copy)
}
