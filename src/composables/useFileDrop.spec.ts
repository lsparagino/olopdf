import { afterEach, describe, expect, it, vi } from 'vitest'
import { useFileDrop, type DroppedFile } from '@/composables/useFileDrop'

const getPathForFile = vi.fn((file: File) => `C:\\docs\\${file.name}`)

function dragEvent(files: File[], types: string[]): DragEvent {
  const event = new Event('drop', { cancelable: true })
  Object.defineProperty(event, 'dataTransfer', { value: { files, types, dropEffect: 'none' } })
  return event as DragEvent
}

afterEach(() => vi.unstubAllGlobals())

describe('useFileDrop', () => {
  it('hands over each file with its path on disk, which File itself does not carry', () => {
    vi.stubGlobal('window', { require: () => ({ webUtils: { getPathForFile } }) })
    const dropped: DroppedFile[][] = []
    const { dropHandlers } = useFileDrop((files) => dropped.push(files))

    dropHandlers.drop(dragEvent([new File(['x'], 'a.pdf'), new File(['x'], 'b.pdf')], ['Files']))

    expect(dropped).toEqual([
      [
        { name: 'a.pdf', path: 'C:\\docs\\a.pdf' },
        { name: 'b.pdf', path: 'C:\\docs\\b.pdf' },
      ],
    ])
  })

  it('leaves drags that carry no files alone', () => {
    const onFiles = vi.fn()
    const { dropHandlers } = useFileDrop(onFiles)
    const event = dragEvent([], ['text/plain'])

    dropHandlers.drop(event)

    expect(onFiles).not.toHaveBeenCalled()
    expect(event.defaultPrevented).toBe(false)
  })
})
