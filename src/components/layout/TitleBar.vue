<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRoute } from 'vue-router'
import type { IpcRendererEvent } from 'electron'
import AppLogo from '@/components/layout/AppLogo.vue'
import { useChromeZoomDefense } from '@/composables/useChromeZoomDefense'
import { useEditHistory } from '@/composables/useEditHistory'
import { basenameOf } from '@/composables/useOpenPdf'
import { usePdfStore } from '@/stores/pdf'
import { ipcSend } from '@/utils/electron'

useChromeZoomDefense()

const route = useRoute()
const pdf = usePdfStore()
const { isDirty } = useEditHistory()
const maximized = ref(false)

const documentName = computed(() => (route.name === 'editor' && pdf.pdfjsDoc ? basenameOf(pdf.filePath) : ''))

const { ipcRenderer, webFrame } = window.require('electron') as typeof import('electron')

function onWindowState(_e: IpcRendererEvent, isMaximized: boolean) {
  maximized.value = isMaximized
}

onMounted(() => {
  // Layer 1 of the zoom defense: lock the renderer's base zoom factor.
  // Reason: Chromium leaks zoom through any single defense; main.js has the others.
  try {
    webFrame.setZoomFactor(1)
    webFrame.setVisualZoomLevelLimits(1, 1)
  } catch {
    /* the other two layers still hold */
  }
  ipcRenderer.on('win:state', onWindowState)
})

onBeforeUnmount(() => {
  ipcRenderer.off('win:state', onWindowState)
})
</script>

<template>
  <header class="relative z-50 flex h-9 shrink-0 items-center border-b border-line bg-bg">
    <div class="app-drag flex h-full min-w-0 flex-1 items-center gap-2 pl-3 text-xs">
      <AppLogo :height="13" />
      <span class="font-medium">OloPDF</span>
      <template v-if="documentName">
        <span class="h-3.5 w-px shrink-0 bg-line" aria-hidden="true" />
        <span class="truncate text-fg-dim">{{ documentName }}</span>
        <span v-if="isDirty" class="shrink-0 text-fg-mute">Not saved</span>
      </template>
    </div>

    <div class="no-drag flex text-fg-dim">
      <button type="button" class="win-btn" aria-label="Minimize" @click="ipcSend('win:min')">
        <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
          <path d="M2 6h8" class="win-glyph" />
        </svg>
      </button>
      <button type="button" class="win-btn" :aria-label="maximized ? 'Restore' : 'Maximize'" @click="ipcSend('win:max')">
        <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
          <path v-if="maximized" d="M4.5 3.5v-1h5v5h-1M2.5 4.5h5v5h-5z" class="win-glyph" />
          <path v-else d="M2.5 2.5h7v7h-7z" class="win-glyph" />
        </svg>
      </button>
      <button type="button" class="win-btn win-close" aria-label="Close" @click="ipcSend('win:close')">
        <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
          <path d="M2.5 2.5l7 7M9.5 2.5l-7 7" class="win-glyph" />
        </svg>
      </button>
    </div>
  </header>
</template>

<style scoped>
@reference '../../assets/main.css';

.win-btn {
  @apply grid h-9 w-[46px] place-items-center transition-colors duration-150 hover:bg-active hover:text-fg focus-visible:-outline-offset-2;
}
.win-close {
  @apply hover:bg-danger hover:text-on-danger;
}
.win-glyph {
  fill: none;
  stroke: currentColor;
}
</style>
