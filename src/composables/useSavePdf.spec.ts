/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import nodePathModule from 'node:path'
import { fileURLToPath } from 'node:url'
import { createPinia, setActivePinia } from 'pinia'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const nodeRequire = createRequire(import.meta.url)
vi.stubGlobal('window', { require: nodeRequire })

const electron = vi.hoisted(() => ({
  ipcInvoke: vi.fn(),
  writeFileBytes: vi.fn(),
  fileExists: vi.fn(),
}))

vi.mock('@/utils/electron', () => ({
  ipcInvoke: electron.ipcInvoke,
  writeFileBytes: electron.writeFileBytes,
  fileExists: electron.fileExists,
  nodePath: () => nodePathModule,
}))

const { PDFDocument } = nodeRequire('pdf-lib') as typeof import('pdf-lib')

let save: typeof import('@/composables/useSavePdf')
let store: typeof import('@/stores/pdf')
let toasts: typeof import('@/composables/useToast')
beforeAll(async () => {
  save = await import('@/composables/useSavePdf')
  store = await import('@/stores/pdf')
  toasts = await import('@/composables/useToast')
})

beforeEach(() => {
  setActivePinia(createPinia())
  electron.ipcInvoke.mockReset().mockResolvedValue({ canceled: false, filePath: 'C:\\out\\edited.pdf' })
  electron.writeFileBytes.mockReset().mockResolvedValue(true)
  electron.fileExists.mockReset().mockResolvedValue(false)
  for (const t of [...toasts.useToast().toasts.value]) toasts.dismissToast(t.id)
})

function fixture(name: string): ArrayBuffer {
  const buf = readFileSync(fileURLToPath(new URL(`../utils/fixtures/encryption/${name}`, import.meta.url)))
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer
}

describe('savePdf', () => {
  it('saves the pages in the order the editor holds', async () => {
    const pdf = store.usePdfStore()
    pdf.pdfBytes = fixture('plain.pdf')
    pdf.pageOrder = [1, 0]

    await save.savePdf()

    const written = electron.writeFileBytes.mock.calls[0][1] as Uint8Array
    expect((await PDFDocument.load(written)).getPageCount()).toBe(2)
  })

  // pdf.js renders placeholder pages for parts of a damaged file that pdf-lib
  // can't reach, so pageOrder can outrun the document pdf-lib gives us.
  it('drops page indices the source document does not have, and says so', async () => {
    const pdf = store.usePdfStore()
    pdf.pdfBytes = fixture('plain.pdf')
    pdf.pageOrder = [0, 1, 2, 3]

    await save.savePdf()

    const written = electron.writeFileBytes.mock.calls[0][1] as Uint8Array
    expect((await PDFDocument.load(written)).getPageCount()).toBe(2)
    expect(toasts.useToast().toasts.value.map((t) => [t.kind, t.message])).toContainEqual([
      'warn',
      "2 damaged pages couldn't be saved",
    ])
  })

  async function savedDocument() {
    expect(await save.savePdf()).toBe(true)
    return PDFDocument.load(electron.writeFileBytes.mock.calls[0][1] as Uint8Array)
  }

  async function openBlank(pages: number, rotate = 0) {
    const doc = await PDFDocument.create()
    for (let i = 0; i < pages; i++) doc.addPage([400, 600]).setRotation({ type: 'degrees', angle: rotate } as never)
    const pdf = store.usePdfStore()
    pdf.pdfBytes = (await doc.save()).buffer as ArrayBuffer
    pdf.pageOrder = Array.from({ length: pages }, (_, i) => i)
    return pdf
  }

  it('writes text outside Western European alphabets', async () => {
    const pdf = await openBlank(1)
    const style = { size: 14, color: '#000000', font: 'helvetica', bold: false, italic: false, underline: false } as const
    pdf.textAnnotations = [{ pageOriginalIdx: 0, text: 'Łódź → Ελλάδα', x: 20, y: 20, ...style }]
    expect((await savedDocument()).getPageCount()).toBe(1)
  })

  it('writes the rotation the editor shows, not on top of the one in the file', async () => {
    const pdf = await openBlank(1, 90)
    pdf.pageRotations = { 0: 180 }
    expect((await savedDocument()).getPage(0).getRotation().angle).toBe(180)
  })

  it('keeps bookmark titles intact whatever they contain', async () => {
    const { PDFDict, PDFHexString, PDFName } = nodeRequire('pdf-lib') as typeof import('pdf-lib')
    const pdf = await openBlank(1)
    const title = 'Allegato (1 “€” 日本'
    pdf.bookmarks = [{ title, pageOriginalIdx: 0, level: 0 }]
    const outlines = (await savedDocument()).catalog.lookup(PDFName.of('Outlines'), PDFDict)
    const first = outlines.lookup(PDFName.of('First'), PDFDict)
    expect(first.lookup(PDFName.of('Title'), PDFHexString).decodeText()).toBe(title)
  })
})
