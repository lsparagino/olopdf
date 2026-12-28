// Picks a font that can actually write a piece of text into a PDF.
//
// The 14 standard fonts need no embedding but only cover WinAnsi (Western
// European). Anything else — "Łódź", "→", "Ελλάδα", "日本語" — makes pdf-lib throw,
// which used to fail the whole save. Those texts get a subset of a Windows font
// embedded instead: the same family the preview shows, then broader fallbacks.

import type { PDFDocument as PdfDocument, PDFFont } from 'pdf-lib'
import { pickStandardFont, type FontFamily } from '@/utils/pdf'

interface FontkitFont {
  hasGlyphForCodePoint(codePoint: number): boolean
}
interface FontkitCollection {
  fonts: FontkitFont[]
}
interface Fontkit {
  create(data: Uint8Array, name?: string): FontkitFont | FontkitCollection
}

export interface TextStyle {
  font: FontFamily
  bold: boolean
  italic: boolean
}

const FAMILY_FILES: Record<FontFamily, [string, string, string, string]> = {
  // regular, bold, italic, bold italic
  helvetica: ['arial.ttf', 'arialbd.ttf', 'ariali.ttf', 'arialbi.ttf'],
  times: ['times.ttf', 'timesbd.ttf', 'timesi.ttf', 'timesbi.ttf'],
  courier: ['cour.ttf', 'courbd.ttf', 'couri.ttf', 'courbi.ttf'],
}

const FALLBACK_FILES = [
  'segoeui.ttf',
  'msyh.ttc',
  'YuGothM.ttc',
  'msgothic.ttc',
  'malgun.ttf',
  'Nirmala.ttc',
  'Nirmala.ttf',
  'LeelawUI.ttf',
  'ebrima.ttf',
  'seguisym.ttf',
  'seguiemj.ttf',
]

const fileCache = new Map<string, Uint8Array | null>()

function nodeRequire(): NodeJS.Require {
  return (window as unknown as { require: NodeJS.Require }).require
}

function firstOf(font: FontkitFont | FontkitCollection): FontkitFont {
  return 'fonts' in font ? font.fonts[0] : font
}

// pdf-lib expects a single font; .ttc files hold several, regular first.
const fontkit: Fontkit = {
  create(data) {
    const lib = nodeRequire()('@pdf-lib/fontkit') as Fontkit & { default?: Fontkit }
    return firstOf((lib.default ?? lib).create(data))
  },
}

async function readSystemFont(file: string): Promise<Uint8Array | null> {
  const cached = fileCache.get(file)
  if (cached !== undefined) return cached
  const req = nodeRequire()
  const fs = req('fs') as typeof import('fs')
  const path = req('path') as typeof import('path')
  let data: Uint8Array | null = null
  try {
    data = new Uint8Array(await fs.promises.readFile(path.join(process.env.WINDIR ?? 'C:\\Windows', 'Fonts', file)))
  } catch {
    /* not installed on this machine */
  }
  fileCache.set(file, data)
  return data
}

function codePoints(text: string): number[] {
  return [...new Set([...text].map((ch) => ch.codePointAt(0) as number))].filter((cp) => cp > 0x20)
}

export class UnsupportedTextError extends Error {
  constructor(text: string, char: string | null) {
    const excerpt = text.length > 30 ? `${text.slice(0, 30)}…` : text
    super(
      char
        ? `no font on this computer can write "${char}" in the text "${excerpt}"`
        : `no single font on this computer can write all of the text "${excerpt}"`,
    )
    this.name = 'UnsupportedTextError'
  }
}

export function createFontPicker(doc: PdfDocument): (text: string, style: TextStyle) => Promise<PDFFont> {
  const embedded = new Map<string, Promise<PDFFont>>()
  let fontkitReady = false

  function embedOnce(key: string, source: string | Uint8Array): Promise<PDFFont> {
    let font = embedded.get(key)
    if (!font) {
      font = typeof source === 'string' ? doc.embedFont(source) : doc.embedFont(source, { subset: true })
      embedded.set(key, font)
    }
    return font
  }

  return async function pick(text, style) {
    const standardName = pickStandardFont(style.font, style.bold, style.italic)
    const standard = await embedOnce(standardName, standardName)
    const wanted = codePoints(text)
    const covered = new Set(standard.getCharacterSet())
    if (wanted.every((cp) => covered.has(cp))) return standard

    if (!fontkitReady) {
      doc.registerFontkit(fontkit as unknown as Parameters<PdfDocument['registerFontkit']>[0])
      fontkitReady = true
    }
    const variant = (style.bold ? 1 : 0) + (style.italic ? 2 : 0)
    const missingEverywhere = new Set(wanted)
    for (const file of [FAMILY_FILES[style.font][variant], ...FALLBACK_FILES]) {
      const data = await readSystemFont(file)
      if (!data) continue
      const probe = firstOf(fontkit.create(data))
      const missing = wanted.filter((cp) => !probe.hasGlyphForCodePoint(cp))
      if (missing.length === 0) return embedOnce(file, data)
      for (const cp of wanted) if (!missing.includes(cp)) missingEverywhere.delete(cp)
    }
    const [first] = missingEverywhere
    throw new UnsupportedTextError(text, first === undefined ? null : String.fromCodePoint(first))
  }
}
