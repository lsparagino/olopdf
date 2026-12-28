// Where inserted text goes, in the viewer and in the saved file.
//
// Two rules decide it, and both sides have to agree or the saved PDF doesn't
// match the preview:
//
//   * A per-page text sticks to the page. Its position is kept in unrotated page
//     space together with the rotation the page was being read at, so it comes out
//     upright when placed and turns with the page if the page is rotated later.
//   * A repeating text (header/footer) sticks to the reader. Its position is the
//     one seen on screen, so it lands in the same corner, upright, on every page
//     even when some pages are landscape scans turned with /Rotate.

import {
  forwardTransform,
  inverseDelta,
  inverseTransform,
  normalizeRotation,
  type FontFamily,
} from '@/utils/pdf'

export interface PageGeometry {
  // Clockwise display rotation of the page.
  rotation: number
  // Page size before rotation.
  uW: number
  uH: number
}

export interface PlacedPosition {
  x: number
  y: number
  // The page rotation the text was placed at; it reads upright at that rotation.
  rotation?: number
}

export interface PageBox {
  x: number
  y: number
  width: number
  height: number
}

// Line pitch of multi-line text, as a multiple of the font size. Set explicitly
// on both sides: the browser and pdf-lib have different defaults.
export const TEXT_LINE_HEIGHT = 1.2

// Ascent and descent of the fonts that render each family on Windows (Arial,
// Times New Roman, Courier New), as a fraction of the font size.
const FONT_EXTENTS: Record<FontFamily, { ascent: number; descent: number }> = {
  helvetica: { ascent: 0.905, descent: 0.212 },
  times: { ascent: 0.891, descent: 0.216 },
  courier: { ascent: 0.833, descent: 0.3 },
}

// Distance from the top of a line box down to its baseline, in font sizes. CSS
// centres the glyph box in the line, so half the leftover space sits above it.
export function baselineRatio(font: FontFamily): number {
  const { ascent, descent } = FONT_EXTENTS[font]
  return (TEXT_LINE_HEIGHT - (ascent + descent)) / 2 + ascent
}

// Top-left corner (in displayed page units) and clockwise angle for the preview.
export function viewPlacement(
  pos: PlacedPosition,
  isRepeat: boolean,
  geom: PageGeometry,
): { cx: number; cy: number; angle: number } {
  if (isRepeat) return { cx: pos.x, cy: pos.y, angle: 0 }
  const { cx, cy } = forwardTransform(pos.x, pos.y, geom.uW, geom.uH, geom.rotation)
  return { cx, cy, angle: normalizeRotation(geom.rotation - (pos.rotation ?? 0)) }
}

// Inverse of viewPlacement for a point the user clicked or dropped text on.
export function placementFromView(
  cx: number,
  cy: number,
  isRepeat: boolean,
  geom: PageGeometry,
): Required<PlacedPosition> {
  if (isRepeat) return { x: cx, y: cy, rotation: 0 }
  const { x, y } = inverseTransform(cx, cy, geom.uW, geom.uH, geom.rotation)
  return { x, y, rotation: normalizeRotation(geom.rotation) }
}

// Moves a position by a screen-space drag, keeping its anchor on the page.
export function movePlacement(
  origin: PlacedPosition,
  dCx: number,
  dCy: number,
  isRepeat: boolean,
  geom: PageGeometry,
): { x: number; y: number } {
  const sideways = normalizeRotation(geom.rotation) % 180 !== 0
  const { dx, dy } = isRepeat ? { dx: dCx, dy: dCy } : inverseDelta(dCx, dCy, geom.rotation)
  const maxX = isRepeat && sideways ? geom.uH : geom.uW
  const maxY = isRepeat && sideways ? geom.uW : geom.uH
  return {
    x: Math.max(0, Math.min(maxX, origin.x + dx)),
    y: Math.max(0, Math.min(maxY, origin.y + dy)),
  }
}

export interface TextLine {
  text: string
  // Start of the baseline in PDF user space (bottom-left origin).
  x: number
  y: number
}

export interface UserSpaceText {
  lines: TextLine[]
  // Counter-clockwise, as PDF text matrices and pdf-lib expect.
  angle: number
}

// Baselines for the saved file, one per line of the text.
export function userSpaceText(
  text: string,
  font: FontFamily,
  size: number,
  pos: PlacedPosition,
  isRepeat: boolean,
  pageRotation: number,
  box: PageBox,
): UserSpaceText {
  const rotation = isRepeat ? normalizeRotation(pageRotation) : normalizeRotation(pos.rotation ?? 0)
  const anchor = isRepeat ? inverseTransform(pos.x, pos.y, box.width, box.height, rotation) : pos
  // "Down the page" for text turned counter-clockwise by `rotation`.
  const rad = (rotation * Math.PI) / 180
  const downX = Math.sin(rad)
  const downY = -Math.cos(rad)
  const lines = text.split('\n').map((line, i) => {
    const drop = size * (baselineRatio(font) + i * TEXT_LINE_HEIGHT)
    return {
      text: line,
      x: box.x + anchor.x + downX * drop,
      y: box.y + box.height - anchor.y + downY * drop,
    }
  })
  return { lines, angle: rotation }
}
