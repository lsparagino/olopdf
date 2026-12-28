// Page thumbnails: painted only while they're near the viewport, a couple at a
// time. Painting all of them on open kept the worker busy for the whole document
// before the page the user is looking at got its turn.

import { usePdfStore } from '@/stores/pdf'

interface PdfPageLike {
  getViewport(opts: { scale: number; rotation?: number }): { width: number; height: number }
  render(opts: { canvasContext: CanvasRenderingContext2D; viewport: unknown }): {
    promise: Promise<void>
  }
}

interface ThumbJob {
  canvas: HTMLCanvasElement
  key: string
  origIdx: number
  rotation: number
  targetWidth: number
}

const MAX_PARALLEL = 2
// A thumbnail is ~0.3 MB of pixels, so this bounds the cache at roughly 50 MB.
const MAX_CACHED = 160

const cache = new Map<string, HTMLCanvasElement>()
const wanted = new WeakMap<HTMLCanvasElement, string>()
const queue: ThumbJob[] = []
let running = 0

function cacheKey(origIdx: number, rotation: number, targetWidth: number): string {
  return `${usePdfStore().documentId}:${origIdx}:${rotation}:${targetWidth}`
}

function blit(canvas: HTMLCanvasElement, source: HTMLCanvasElement): void {
  canvas.width = source.width
  canvas.height = source.height
  canvas.getContext('2d')?.drawImage(source, 0, 0)
}

export function paintThumb(
  canvas: HTMLCanvasElement,
  origIdx: number,
  rotation: number,
  targetWidth: number,
): void {
  const key = cacheKey(origIdx, rotation, targetWidth)
  wanted.set(canvas, key)
  const cached = cache.get(key)
  if (cached) {
    blit(canvas, cached)
    return
  }
  queue.push({ canvas, key, origIdx, rotation, targetWidth })
  pump()
}

// Scrolled out of reach: skip it if it's still queued, and free its pixels.
export function releaseThumb(canvas: HTMLCanvasElement): void {
  wanted.delete(canvas)
  canvas.width = 0
  canvas.height = 0
}

function pump(): void {
  while (running < MAX_PARALLEL) {
    const job = queue.shift()
    if (!job) return
    if (wanted.get(job.canvas) !== job.key) continue
    running++
    void runJob(job).finally(() => {
      running--
      pump()
    })
  }
}

async function runJob({ canvas, key, origIdx, rotation, targetWidth }: ThumbJob): Promise<void> {
  const doc = usePdfStore().pdfjsDoc
  if (!doc) return
  try {
    let painted = cache.get(key)
    if (!painted) {
      const page = (await doc.getPage(origIdx + 1)) as PdfPageLike
      const scale = targetWidth / page.getViewport({ scale: 1, rotation }).width
      const viewport = page.getViewport({ scale, rotation })
      // Off screen first: two renders for the same thumbnail (a quick double
      // rotate) must not draw over each other on the visible canvas.
      painted = document.createElement('canvas')
      painted.width = Math.max(1, Math.floor(viewport.width))
      painted.height = Math.max(1, Math.floor(viewport.height))
      const ctx = painted.getContext('2d')
      if (!ctx) return
      await page.render({ canvasContext: ctx, viewport }).promise
      cache.set(key, painted)
      while (cache.size > MAX_CACHED) cache.delete(cache.keys().next().value as string)
    }
    if (wanted.get(canvas) === key) blit(canvas, painted)
  } catch {
    /* the page can't be drawn, or its document was closed */
  }
}

export interface DragHandlers {
  onDragStart(e: DragEvent, uiIdx: number): void
  onDragEnd(e: DragEvent): void
  onDragOver(e: DragEvent, uiIdx: number): void
  onDragLeave(e: DragEvent): void
  onDrop(e: DragEvent, uiIdx: number, axis: 'x' | 'y'): void
}

let dragSrcIdx: number | null = null

export function createPageDragHandlers(
  axis: 'x' | 'y',
  onMove: (src: number, dest: number) => void,
): DragHandlers {
  return {
    onDragStart(e, uiIdx) {
      dragSrcIdx = uiIdx
      ;(e.currentTarget as HTMLElement).classList.add('dragging')
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = 'move'
        try {
          e.dataTransfer.setData('text/plain', String(uiIdx))
        } catch {
          /* ignore */
        }
      }
    },
    onDragEnd(e) {
      ;(e.currentTarget as HTMLElement).classList.remove('dragging')
      document
        .querySelectorAll('.drop-before, .drop-after')
        .forEach((t) => t.classList.remove('drop-before', 'drop-after'))
      dragSrcIdx = null
    },
    onDragOver(e) {
      // Files dragged in from outside are not a reorder.
      if (dragSrcIdx === null) return
      e.preventDefault()
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'
      const el = e.currentTarget as HTMLElement
      const r = el.getBoundingClientRect()
      const before =
        axis === 'x' ? e.clientX - r.left < r.width / 2 : e.clientY - r.top < r.height / 2
      el.classList.toggle('drop-before', before)
      el.classList.toggle('drop-after', !before)
    },
    onDragLeave(e) {
      const el = e.currentTarget as HTMLElement
      // dragleave also fires when the pointer crosses onto a child element.
      if (el.contains(e.relatedTarget as Node | null)) return
      el.classList.remove('drop-before', 'drop-after')
    },
    onDrop(e, uiIdx, ax) {
      e.preventDefault()
      const el = e.currentTarget as HTMLElement
      const tgt = uiIdx
      const src = dragSrcIdx
      el.classList.remove('drop-before', 'drop-after')
      if (src === null || src === tgt) return
      const r = el.getBoundingClientRect()
      const before =
        ax === 'x' ? e.clientX - r.left < r.width / 2 : e.clientY - r.top < r.height / 2
      const dest = before ? tgt : tgt + 1
      onMove(src, dest)
    },
  }
}
