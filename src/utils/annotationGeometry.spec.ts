import { describe, expect, it, vi } from 'vitest'

vi.stubGlobal('window', { require: () => ({ StandardFonts: {} }) })
const { baselineRatio, movePlacement, placementFromView, userSpaceText, viewPlacement } = await import('@/utils/annotationGeometry')

const BOX = { x: 0, y: 0, width: 400, height: 600 }

describe('text placement', () => {
  it.each([0, 90, 180, 270])('shows a text where it was clicked, upright, on a page turned %i°', (rotation) => {
    const geom = { rotation, uW: 400, uH: 600 }
    const placed = placementFromView(50, 80, false, geom)
    const shown = viewPlacement(placed, false, geom)
    expect(shown.cx).toBeCloseTo(50)
    expect(shown.cy).toBeCloseTo(80)
    expect(shown.angle).toBe(0)
  })

  it('turns a page text with the page, and leaves a repeating one upright', () => {
    const placed = placementFromView(50, 80, false, { rotation: 0, uW: 400, uH: 600 })
    const turned = { rotation: 90, uW: 400, uH: 600 }
    expect(viewPlacement(placed, false, turned).angle).toBe(90)
    expect(viewPlacement({ x: 50, y: 80 }, true, turned)).toEqual({ cx: 50, cy: 80, angle: 0 })
  })

  it('drags along the screen on a turned page', () => {
    const geom = { rotation: 90, uW: 400, uH: 600 }
    const start = placementFromView(50, 80, false, geom)
    const moved = movePlacement(start, 30, 10, false, geom)
    const shown = viewPlacement({ ...start, ...moved }, false, geom)
    expect(shown.cx).toBeCloseTo(80)
    expect(shown.cy).toBeCloseTo(90)
  })
})

describe('userSpaceText', () => {
  it('puts baselines below the anchor, counted from the crop box', () => {
    const box = { x: 100, y: 200, width: 400, height: 400 }
    const { lines, angle } = userSpaceText('one\ntwo', 'helvetica', 10, { x: 20, y: 30 }, false, 0, box)
    expect(angle).toBe(0)
    expect(lines[0].x).toBeCloseTo(120)
    expect(lines[0].y).toBeCloseTo(570 - 10 * baselineRatio('helvetica'))
    expect(lines[0].y - lines[1].y).toBeCloseTo(12)
  })

  it('writes a repeating text upright on a page with /Rotate 90', () => {
    const { lines, angle } = userSpaceText('header', 'helvetica', 10, { x: 20, y: 30 }, true, 90, BOX)
    expect(angle).toBe(90)
    // Turned clockwise by 90°, "20 from the left, 30 from the top" is 30 in from
    // the sheet's left edge and 20 up from its bottom.
    expect(lines[0].x).toBeCloseTo(30 + 10 * baselineRatio('helvetica'))
    expect(lines[0].y).toBeCloseTo(20)
  })
})
