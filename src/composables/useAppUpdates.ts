import { onBeforeUnmount, onMounted } from 'vue'
import { toast } from '@/composables/useToast'
import { confirmLeavingDocument } from '@/composables/useUnsavedChanges'
import { ipcSend } from '@/utils/electron'
import type { IpcRendererEvent } from 'electron'

interface AvailablePayload {
  version: string
  portable: boolean
}
interface DownloadedPayload {
  version: string
}
interface ErrorPayload {
  message: string
}

// Wires up the renderer to the auto-updater events fired by main.js.
// NSIS-installed copies download silently and prompt to restart once the
// download finishes. Portable copies can't self-update — we point those
// users at the GitHub Releases page instead.
export function useAppUpdates() {
  const electron = (window as unknown as { require: (m: string) => typeof import('electron') }).require('electron')
  const { ipcRenderer } = electron

  const onAvailable = (_e: IpcRendererEvent, payload: AvailablePayload) => {
    if (payload.portable) {
      // Offered, not opened: a browser window popping up on every launch is what
      // this used to do.
      toast(`OloPDF ${payload.version} is available`, '', {
        sticky: true,
        action: { label: 'Download', run: () => ipcSend('update:open-releases') },
      })
      return
    }
    toast(`Downloading OloPDF ${payload.version}…`, '')
  }
  const onDownloaded = (_e: IpcRendererEvent, payload: DownloadedPayload) => {
    // Sticky: until the user relaunches they're still running the old version,
    // and a fix they were told about "not working" is easy to misread.
    toast(`OloPDF ${payload.version} is ready to install`, 'success', {
      sticky: true,
      action: { label: 'Restart now', run: () => void restartToUpdate() },
    })
  }
  const onError = (_e: IpcRendererEvent, payload: ErrorPayload) => {
    // Silent in production-noise terms — log only. A failed update check
    // shouldn't surface a scary toast to the user.
    console.warn('[updater]', payload.message)
  }

  async function restartToUpdate() {
    if (await confirmLeavingDocument()) ipcSend('update:install')
  }

  onMounted(() => {
    ipcRenderer.on('update:available', onAvailable)
    ipcRenderer.on('update:downloaded', onDownloaded)
    ipcRenderer.on('update:error', onError)
  })
  onBeforeUnmount(() => {
    ipcRenderer.off('update:available', onAvailable)
    ipcRenderer.off('update:downloaded', onDownloaded)
    ipcRenderer.off('update:error', onError)
  })
}
