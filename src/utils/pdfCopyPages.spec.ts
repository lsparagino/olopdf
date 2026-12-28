/// <reference types="node" />
import { createRequire } from 'node:module'
import type { PDFDocument as PdfDocument, PDFPage } from 'pdf-lib'
import { beforeAll, describe, expect, it, vi } from 'vitest'

const nodeRequire = createRequire(import.meta.url)
vi.stubGlobal('window', { require: nodeRequire })
const { PDFDocument, PDFArray, PDFDict, PDFName, PDFRef, PDFString } = nodeRequire('pdf-lib') as typeof import('pdf-lib')

let copyPagesInto: typeof import('@/utils/pdfCopyPages').copyPagesInto
beforeAll(async () => {
  copyPagesInto = (await import('@/utils/pdfCopyPages')).copyPagesInto
})

function addLink(doc: PdfDocument, from: PDFPage, dest: unknown): void {
  const link = doc.context.register(
    doc.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [0, 0, 50, 20], Dest: dest as never }),
  )
  from.node.set(PDFName.of('Annots'), doc.context.obj([link]))
}

async function reload(doc: PdfDocument): Promise<PdfDocument> {
  return PDFDocument.load(await doc.save())
}

function linkTarget(doc: PdfDocument, page: number): number {
  const annots = doc.getPage(page).node.lookup(PDFName.of('Annots'), PDFArray)
  const dest = annots.lookup(0, PDFDict).lookup(PDFName.of('Dest'), PDFArray)
  const target = dest.get(0)
  return target instanceof PDFRef ? doc.getPages().findIndex((p) => p.ref === target) : -1
}

function countPageObjects(doc: PdfDocument): number {
  return doc.context
    .enumerateIndirectObjects()
    .filter(([, o]) => o instanceof PDFDict && o.get(PDFName.of('Type')) === PDFName.of('Page')).length
}

describe('copyPagesInto', () => {
  it('keeps links pointing at the page they led to, in the new order', async () => {
    const src = await PDFDocument.create()
    const pages = [src.addPage(), src.addPage(), src.addPage()]
    addLink(src, pages[0], [pages[2].ref, 'Fit'])
    const out = await PDFDocument.create()
    copyPagesInto(out, src, [2, 0], { keepDocumentInfo: true })
    const saved = await reload(out)
    expect(saved.getPageCount()).toBe(2)
    expect(linkTarget(saved, 1)).toBe(0)
  })

  it('leaves nothing of a deleted page behind, even when a link leads to it', async () => {
    const src = await PDFDocument.create()
    const pages = [src.addPage(), src.addPage()]
    addLink(src, pages[0], [pages[1].ref, 'Fit'])
    const out = await PDFDocument.create()
    copyPagesInto(out, src, [0], { keepDocumentInfo: true })
    expect(countPageObjects(await reload(out))).toBe(1)
  })

  it('resolves named destinations, which live outside the pages', async () => {
    const src = await PDFDocument.create()
    const pages = [src.addPage(), src.addPage()]
    src.catalog.set(PDFName.of('Dests'), src.context.obj({ chapter: [pages[1].ref, 'Fit'] }))
    addLink(src, pages[0], PDFName.of('chapter'))
    const out = await PDFDocument.create()
    copyPagesInto(out, src, [0, 1], { keepDocumentInfo: true })
    expect(linkTarget(await reload(out), 0)).toBe(1)
  })

  it('keeps form fields fillable, and drops those of deleted pages', async () => {
    const src = await PDFDocument.create()
    const [first, second] = [src.addPage(), src.addPage()]
    const kept = src.getForm().createTextField('name')
    kept.setText('Ada')
    kept.addToPage(first)
    src.getForm().createTextField('gone').addToPage(second)
    const out = await PDFDocument.create()
    copyPagesInto(out, src, [0], { keepDocumentInfo: true })
    const form = (await reload(out)).getForm()
    expect(form.getFields().map((f) => f.getName())).toEqual(['name'])
    expect(form.getTextField('name').getText()).toBe('Ada')
  })

  it('gives same-named fields of merged files their own names', async () => {
    async function formWith(value: string) {
      const doc = await PDFDocument.create()
      const field = doc.getForm().createTextField('name')
      field.setText(value)
      field.addToPage(doc.addPage())
      return doc
    }
    const out = await PDFDocument.create()
    copyPagesInto(out, await formWith('one'), [0])
    copyPagesInto(out, await formWith('two'), [0])
    const form = (await reload(out)).getForm()
    expect(form.getFields().map((f) => [f.getName(), form.getTextField(f.getName()).getText()])).toEqual([
      ['name', 'one'],
      ['name_2', 'two'],
    ])
  })

  it('carries the title over only when asked', async () => {
    const src = await PDFDocument.create()
    src.addPage()
    src.context.trailerInfo.Info = src.context.register(src.context.obj({ Title: PDFString.of('Report') }))
    const edited = await PDFDocument.create()
    copyPagesInto(edited, src, [0], { keepDocumentInfo: true })
    expect((await reload(edited)).getTitle()).toBe('Report')
    const merged = await PDFDocument.create()
    copyPagesInto(merged, src, [0])
    expect((await reload(merged)).getTitle()).not.toBe('Report')
  })
})
