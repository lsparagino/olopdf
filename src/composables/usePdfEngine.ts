// pdf.js loaded via window.require (nodeIntegration: true) so the bundler
// never sees it.
//
// Worker is loaded as a Blob URL from the resolved Node path of pdf.worker.js.
// Reason: this works in dev (Vite serves bundled JS but Node still resolves node_modules)
// and in prod (electron-builder includes node_modules in the asar; require.resolve still
// resolves there). A path-based GlobalWorkerOptions.workerSrc breaks under asar — keep
// the Blob URL trick.

import type { PDFDocumentProxy } from 'pdfjs-dist'

type PdfjsLib = typeof import('pdfjs-dist')

interface CMapData {
  cMapData: Uint8Array
  compressionType: number
}

const CMAP_BINARY = 1

let pdfjsLib: PdfjsLib | null = null
let workerInitialized = false
let packageDir: string | null = null

function getElectronRequire(): NodeJS.Require {
  return (window as unknown as { require: NodeJS.Require }).require
}

function pdfjsDir(): string {
  if (!packageDir) {
    const req = getElectronRequire()
    const path = req('path') as typeof import('path')
    packageDir = path.dirname(req.resolve('pdfjs-dist/package.json'))
  }
  return packageDir
}

async function readPackageFile(...parts: string[]): Promise<Uint8Array> {
  const req = getElectronRequire()
  const fs = req('fs') as typeof import('fs')
  const path = req('path') as typeof import('path')
  return new Uint8Array(await fs.promises.readFile(path.join(pdfjsDir(), ...parts)))
}

// pdf.js ships its CJK character maps and the 14 standard fonts as data files.
// Its default readers fetch them over a URL, which doesn't work from an asar;
// without them, pages using a predefined CMap render blank.
class FsCMapReaderFactory {
  async fetch({ name }: { name: string }): Promise<CMapData> {
    return { cMapData: await readPackageFile('cmaps', `${name}.bcmap`), compressionType: CMAP_BINARY }
  }
}

class FsStandardFontDataFactory {
  fetch({ filename }: { filename: string }): Promise<Uint8Array> {
    return readPackageFile('standard_fonts', filename)
  }
}

function setupWorker(lib: PdfjsLib) {
  if (workerInitialized) return
  workerInitialized = true
  try {
    const req = getElectronRequire()
    const fs = req('fs') as typeof import('fs')
    const workerPath = req.resolve('pdfjs-dist/legacy/build/pdf.worker.js')
    // Bytes, not text: in Electron 45 a Blob made from a string this large that Node
    // read out of the asar crashes the renderer. Only the packaged app shows it.
    const code = new Uint8Array(fs.readFileSync(workerPath))
    const blob = new Blob([code], { type: 'application/javascript' })
    lib.GlobalWorkerOptions.workerSrc = URL.createObjectURL(blob)
  } catch (e) {
    console.error('pdf.js worker setup failed', e)
  }
}

export function usePdfjs(): PdfjsLib {
  if (!pdfjsLib) {
    const req = getElectronRequire()
    pdfjsLib = req('pdfjs-dist/legacy/build/pdf.js') as PdfjsLib
    setupWorker(pdfjsLib)
  }
  return pdfjsLib
}

// The one way to open a document with pdf.js. Every caller must go through it:
// `isEvalSupported: false` is a security boundary, not a tuning knob. With eval
// allowed, pdf.js 3.x builds functions out of font data taken from the file
// (CVE-2024-4367), and this renderer has Node integration — so opening a crafted
// PDF would run its code with full access to the machine.
export function openPdfjsDocument(bytes: ArrayBuffer): Promise<PDFDocumentProxy> {
  return usePdfjs().getDocument({
    // pdf.js transfers the buffer it's given; the caller keeps the original.
    data: bytes.slice(0),
    isEvalSupported: false,
    useWorkerFetch: false,
    CMapReaderFactory: FsCMapReaderFactory,
    StandardFontDataFactory: FsStandardFontDataFactory,
  }).promise
}

// Each open document holds a worker-side copy of the file. Nothing frees it
// implicitly, so whoever replaces a document has to release the old one.
export function releasePdfjsDocument(doc: unknown): void {
  const destroy = (doc as { destroy?: () => Promise<void> } | null)?.destroy
  if (typeof destroy !== 'function') return
  destroy.call(doc).catch(() => {
    /* already torn down */
  })
}
