<script setup lang="ts">
import { FileStack, FolderOpen, GitCompare, Shrink } from '@lucide/vue'
import type { Component } from 'vue'
import { useRouter } from 'vue-router'
import WelcomeFooter from '@/components/features/welcome/WelcomeFooter.vue'
import WelcomeRecents from '@/components/features/welcome/WelcomeRecents.vue'
import AppLogo from '@/components/layout/AppLogo.vue'
import UiButton from '@/components/ui/UiButton.vue'
import { useFileDrop, type DroppedFile } from '@/composables/useFileDrop'
import { addMergeFiles, keepPdfFiles, resetMergeFiles } from '@/composables/useMerge'
import { openPdfFromPath, pickAndOpenPdf } from '@/composables/useOpenPdf'

defineOptions({ name: 'WelcomePage' })

interface Tool {
  route: 'merge' | 'compare' | 'compress'
  icon: Component
  label: string
  description: string
}

const TOOLS: Tool[] = [
  { route: 'merge', icon: FileStack, label: 'Merge', description: 'Join several PDFs into one file' },
  { route: 'compare', icon: GitCompare, label: 'Compare', description: 'See what changed between two versions' },
  { route: 'compress', icon: Shrink, label: 'Compress', description: 'Make a PDF smaller' },
]

const router = useRouter()

const { isOver, dropHandlers } = useFileDrop((files) => void onFiles(files))

async function onFiles(dropped: DroppedFile[]) {
  const files = keepPdfFiles(dropped)
  if (files.length === 0) return
  if (files.length === 1) {
    await openPdfFromPath(files[0].path)
    return
  }
  resetMergeFiles()
  await router.push({ name: 'merge' })
  await addMergeFiles(files.map((f) => ({ name: f.name, path: f.path })))
}

function onTool(tool: Tool) {
  if (tool.route === 'merge') resetMergeFiles()
  void router.push({ name: tool.route })
}
</script>

<route lang="json">
{ "name": "welcome" }
</route>

<template>
  <section class="relative h-full overflow-y-auto" v-on="dropHandlers">
    <div class="mx-auto flex min-h-full max-w-[920px] flex-col px-10 pt-[12vh] pb-6">
      <div class="grid flex-1 content-start items-start gap-x-16 gap-y-10 md:grid-cols-[320px_1fr]">
        <div>
          <h1 class="flex items-center gap-3 text-2xl font-semibold">
            <AppLogo :height="26" />
            OloPDF
          </h1>
          <UiButton variant="primary" class="mt-6 h-10 w-full" @click="pickAndOpenPdf">
            <FolderOpen :size="17" aria-hidden="true" />
            Open a PDF
          </UiButton>
          <p class="mt-2 text-center text-xs text-fg-mute">or drop a file anywhere in this window</p>

          <ul class="mt-8">
            <li v-for="tool in TOOLS" :key="tool.route">
              <button
                type="button"
                class="-mx-2 flex w-[calc(100%+16px)] items-center gap-3 rounded-control px-2 py-2 text-left hover:bg-hover"
                @click="onTool(tool)"
              >
                <component :is="tool.icon" :size="18" :stroke-width="1.75" class="shrink-0 text-fg-dim" aria-hidden="true" />
                <span class="flex flex-col">
                  <span class="text-sm font-medium">{{ tool.label }}</span>
                  <span class="text-xs text-fg-mute">{{ tool.description }}</span>
                </span>
              </button>
            </li>
          </ul>
        </div>
        <WelcomeRecents />
      </div>
      <WelcomeFooter />
    </div>

    <div v-if="isOver" class="pointer-events-none fixed inset-x-3 top-12 bottom-3 grid place-items-center rounded-card border-2 border-dashed border-accent bg-accent-soft">
      <p class="text-lg font-semibold text-accent-ink">Drop to open. Several PDFs go to Merge.</p>
    </div>
  </section>
</template>
