// Stops the user from losing edits: asked before anything replaces or closes the
// open document.

import { onBeforeUnmount, onMounted } from 'vue'
import { confirmAction } from '@/composables/useConfirm'
import { clearEditHistory, useEditHistory } from '@/composables/useEditHistory'
import { savePdf } from '@/composables/useSavePdf'
import { commitEditor } from '@/composables/useTextOverlay'
import { usePdfStore } from '@/stores/pdf'
import { ipcSend, nodePath } from '@/utils/electron'

const { isDirty } = useEditHistory()

// True when it's fine to go on: nothing to lose, saved, or given up on purpose.
export async function confirmLeavingDocument(): Promise<boolean> {
  commitEditor()
  if (!isDirty.value) return true
  const { filePath } = usePdfStore()
  const name = filePath ? nodePath().basename(filePath) : 'This document'
  const answer = await confirmAction({
    title: 'Save your changes?',
    message: `${name} has changes that aren't saved yet. OloPDF saves them to a new copy unless you choose the same file.`,
    confirmLabel: "Don't save",
    alternativeLabel: 'Save…',
  })
  if (answer === 'cancel') return false
  if (answer === 'alternative' && !(await savePdf())) return false
  clearEditHistory()
  return true
}

export function useUnsavedChangesGuard(): void {
  async function askThenClose() {
    if (await confirmLeavingDocument()) ipcSend('win:close')
  }
  function onBeforeUnload(e: BeforeUnloadEvent) {
    commitEditor()
    if (!isDirty.value) return
    // Electron cancels the close without a prompt of its own; ask ours instead.
    e.preventDefault()
    e.returnValue = false
    void askThenClose()
  }
  onMounted(() => window.addEventListener('beforeunload', onBeforeUnload))
  onBeforeUnmount(() => window.removeEventListener('beforeunload', onBeforeUnload))
}
