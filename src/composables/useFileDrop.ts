import { ref } from 'vue'
import { pathForFile } from '@/utils/electron'

export interface DroppedFile {
  name: string
  path: string
}

function carriesFiles(e: DragEvent): boolean {
  return !!e.dataTransfer && Array.from(e.dataTransfer.types).includes('Files')
}

// Drop target for files from Explorer: spread `dropHandlers` onto an element with
// v-on. Drags that carry no files (reordering a list inside it) are left alone.
export function useFileDrop(onFiles: (files: DroppedFile[]) => void) {
  const isOver = ref(false)
  // dragenter/dragleave also fire for every child element the pointer crosses;
  // only when they balance out has it really left.
  let depth = 0

  const dropHandlers = {
    dragenter(e: DragEvent) {
      if (!carriesFiles(e)) return
      e.preventDefault()
      depth++
      isOver.value = true
    },
    dragover(e: DragEvent) {
      if (!carriesFiles(e)) return
      e.preventDefault()
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'
    },
    dragleave(e: DragEvent) {
      if (!carriesFiles(e)) return
      depth = Math.max(0, depth - 1)
      if (depth === 0) isOver.value = false
    },
    drop(e: DragEvent) {
      if (!carriesFiles(e)) return
      e.preventDefault()
      e.stopPropagation()
      depth = 0
      isOver.value = false
      onFiles(Array.from(e.dataTransfer?.files ?? [], (file) => ({ name: file.name, path: pathForFile(file) })))
    },
  }

  return { isOver, dropHandlers }
}
