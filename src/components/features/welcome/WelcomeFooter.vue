<script setup lang="ts">
import { PDF_CONFIG } from '@/stores/pdf'
import { openExternal } from '@/utils/electron'
</script>

<template>
  <p class="text-xs text-fg-mute tabular-nums">
    Version {{ appVersion }}, made by
    <button
      type="button"
      class="rounded-[2px] font-medium text-fg-dim underline underline-offset-2 hover:text-fg"
      :title="PDF_CONFIG.CURATOR_URL"
      @click="openExternal(PDF_CONFIG.CURATOR_URL)"
    >
      Olopad
    </button>
  </p>
</template>

<script lang="ts">
// Vite injects __APP_VERSION__ at build time (see vite.config.ts).
const appVersion = __APP_VERSION__
</script>
