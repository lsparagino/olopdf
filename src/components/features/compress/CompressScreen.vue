<script setup lang="ts">
// Compress screen — pick a PDF, choose how, run the engine, save the result.
// State is screen-local (no Pinia slice) because nothing outside needs it.
import { FileText, Shrink } from '@lucide/vue'
import { computed, onBeforeUnmount, ref } from 'vue'
import ScreenHeader from '@/components/layout/ScreenHeader.vue'
import UiButton from '@/components/ui/UiButton.vue'
import UiEmptyState from '@/components/ui/UiEmptyState.vue'
import UiSegmented, { type SegmentedOption } from '@/components/ui/UiSegmented.vue'
import {
  CompressCancelled,
  compressPdf,
  requestCancel,
  type CompressPreset,
  type CompressProgress,
  type CompressResult,
  type CompressStrategy,
} from '@/composables/useCompress'
import { useFileDrop } from '@/composables/useFileDrop'
import { keepPdfFiles } from '@/composables/useMerge'
import { toast } from '@/composables/useToast'
import { ipcInvoke, nodePath, readFileAsArrayBuffer, writeFileBytes } from '@/utils/electron'
import { describeError } from '@/utils/errors'
import { formatBytes } from '@/utils/pdf'

interface OpenDialogResult {
  canceled: boolean
  filePaths: string[]
}
interface SaveDialogResult {
  canceled: boolean
  filePath?: string
}
interface Source {
  bytes: ArrayBuffer
  name: string
  path: string
}
// The result keeps the method that produced it: the user may already have picked
// another one for the next run.
interface FinishedRun extends CompressResult {
  strategy: CompressStrategy
}

const STRATEGIES: Array<{ value: CompressStrategy; label: string; description: string }> = [
  {
    value: 'auto',
    label: 'Automatic',
    description: 'Shrinks the images first. If that barely helps, tries turning pages into images and keeps the smaller file.',
  },
  {
    value: 'image-only',
    label: 'Shrink images only',
    description: 'Text stays selectable and sharp. Works best on documents with photos or scans.',
  },
  {
    value: 'rasterize',
    label: 'Turn pages into images',
    description: 'Usually the smallest file, but text can no longer be selected or searched.',
  },
]
const PRESETS: SegmentedOption<CompressPreset>[] = [
  { value: 'low', label: 'Smallest' },
  { value: 'medium', label: 'Balanced' },
  { value: 'high', label: 'Best quality' },
]
const PRESET_HINTS: Record<CompressPreset, string> = {
  low: '72 DPI. Fine for email and reading on screen; photos look soft when you zoom in.',
  medium: '150 DPI. Good on screen and for everyday printing.',
  high: '300 DPI. Print quality, with modest savings.',
}

const source = ref<Source | null>(null)
const strategy = ref<CompressStrategy>('auto')
const preset = ref<CompressPreset>('low')
const running = ref(false)
const progress = ref<CompressProgress | null>(null)
const result = ref<FinishedRun | null>(null)
let runId = 0

const { isOver, dropHandlers } = useFileDrop((files) => {
  const [file] = keepPdfFiles(files)
  if (file && !running.value) void loadSource(file.path)
})

const progressPct = computed(() => {
  const p = progress.value
  if (!p) return 0
  // Automatic runs two methods and reports its own overall figure, so the bar
  // doesn't jump back to 0% at the handover.
  if (p.overallPct !== undefined) return p.overallPct
  return p.total === 0 ? 0 : Math.round((p.current / p.total) * 100)
})
const progressLabel = computed(() => {
  const p = progress.value
  if (!p) return 'Reading the document…'
  if (p.phase === 'save') return 'Finishing…'
  const step = `${Math.min(p.current + 1, p.total)} of ${p.total}`
  return p.phase === 'rasterize' ? `Page ${step}` : `Image ${step}`
})
const savingsPct = computed(() => Math.max(0, Math.round((1 - (result.value?.ratio ?? 1)) * 100)))

const resultNote = computed(() => {
  const r = result.value
  if (!r) return ''
  if (r.noopReason) return describeNoSavings(r)
  const usedImages = r.strategy === 'rasterize' || r.autoChose === 'rasterize'
  return usedImages
    ? 'Pages were turned into images, so text in this copy can no longer be selected.'
    : 'Text stays selectable.'
})

function describeNoSavings(r: FinishedRun): string {
  if ((r.imagesSkippedCmyk ?? 0) > 0 && r.strategy === 'image-only') {
    return 'Its images use print colours (CMYK), which would shift if they were recompressed. Turning pages into images avoids that.'
  }
  if (r.strategy === 'rasterize') return 'This is mostly text, which takes less space than pictures of it. Try shrinking images only.'
  if (r.strategy === 'image-only') return 'It has no images that would get smaller at this quality. Try a lower quality, or turning pages into images.'
  return 'Neither method made it smaller at this quality. Try a lower quality.'
}

async function loadSource(path: string): Promise<void> {
  try {
    const bytes = await readFileAsArrayBuffer(path)
    source.value = { bytes, path, name: nodePath().basename(path) }
    result.value = null
  } catch (err) {
    toast(`Couldn't open ${nodePath().basename(path)}: ${describeError(err)}`, 'error', { sticky: true })
  }
}

async function onPickFile(): Promise<void> {
  const r = await ipcInvoke<OpenDialogResult>('dialog:open', {
    properties: ['openFile'],
    filters: [{ name: 'PDF', extensions: ['pdf'] }],
  })
  if (!r.canceled && r.filePaths.length > 0) await loadSource(r.filePaths[0])
}

async function onCompress() {
  if (!source.value || running.value) return
  const run = ++runId
  const chosen = strategy.value
  running.value = true
  result.value = null
  progress.value = null
  try {
    const r = await compressPdf({
      srcBytes: source.value.bytes,
      strategy: chosen,
      preset: preset.value,
      onProgress: (p) => {
        if (run === runId) progress.value = p
      },
    })
    if (run === runId) result.value = { ...r, strategy: chosen }
  } catch (err) {
    if (run !== runId || err instanceof CompressCancelled) return
    console.error(err)
    toast(`Couldn't compress ${source.value.name}: ${describeError(err)}`, 'error', { sticky: true })
  } finally {
    if (run === runId) running.value = false
  }
}

async function onSaveResult() {
  if (!result.value || !source.value) return
  const path = nodePath()
  const base = source.value.name.replace(/\.pdf$/i, '')
  const r = await ipcInvoke<SaveDialogResult>('dialog:save', {
    defaultPath: path.join(path.dirname(source.value.path), `${base}-compressed.pdf`),
    filters: [{ name: 'PDF', extensions: ['pdf'] }],
  })
  if (r.canceled || !r.filePath) return
  try {
    await writeFileBytes(r.filePath, result.value.bytes)
    toast(`Saved ${path.basename(r.filePath)}`, 'success')
  } catch (err) {
    console.error(err)
    toast(`Couldn't save the PDF: ${describeError(err)}`, 'error', { sticky: true })
  }
}

// Leaving mid-run would otherwise keep the processor busy for a result nobody sees.
onBeforeUnmount(() => {
  if (running.value) requestCancel()
  runId++
})
</script>

<template>
  <section class="flex h-full flex-col" v-on="dropHandlers">
    <ScreenHeader title="Compress a PDF" />

    <div v-if="!source" class="grid flex-1 place-items-center p-6">
      <UiEmptyState :icon="Shrink" title="Choose a PDF to make smaller" hint="Drop it here or pick it. The original file isn't changed.">
        <UiButton variant="primary" @click="onPickFile">Choose a PDF</UiButton>
      </UiEmptyState>
    </div>

    <div v-else class="min-h-0 flex-1 overflow-y-auto">
      <div class="mx-auto flex max-w-[600px] flex-col gap-7 px-6 py-8">
        <div class="flex items-center gap-3">
          <FileText :size="20" :stroke-width="1.75" class="shrink-0 text-fg-mute" aria-hidden="true" />
          <div class="min-w-0 flex-1">
            <p class="truncate text-base font-medium" :title="source.path">{{ source.name }}</p>
            <p class="text-xs text-fg-mute tabular-nums">{{ formatBytes(source.bytes.byteLength) }}</p>
          </div>
          <UiButton :disabled="running" @click="onPickFile">Choose another…</UiButton>
        </div>

        <fieldset :disabled="running" class="flex flex-col disabled:opacity-60">
          <legend class="mb-2 text-sm font-semibold">Method</legend>
          <label
            v-for="s in STRATEGIES"
            :key="s.value"
            class="flex gap-3 border-t border-line px-2 py-3 last:border-b"
            :class="strategy === s.value ? 'bg-accent-soft' : 'hover:bg-hover'"
          >
            <input v-model="strategy" type="radio" name="strategy" :value="s.value" class="mt-0.5 size-4 shrink-0 accent-accent" />
            <span class="flex flex-col">
              <span class="text-sm font-medium">{{ s.label }}</span>
              <span class="text-xs text-fg-dim">{{ s.description }}</span>
            </span>
          </label>
        </fieldset>

        <div>
          <h2 class="mb-2 text-sm font-semibold">Quality</h2>
          <UiSegmented v-model="preset" :options="PRESETS" label="Quality" :disabled="running" />
          <p class="mt-2 text-xs text-fg-mute">{{ PRESET_HINTS[preset] }}</p>
        </div>

        <div v-if="running" class="flex items-center gap-4">
          <div class="flex-1">
            <div class="mb-1.5 flex justify-between text-xs text-fg-dim tabular-nums">
              <span role="status">{{ progressLabel }}</span>
              <span>{{ progressPct }}%</span>
            </div>
            <progress class="compress-progress" :value="progressPct" max="100" aria-label="Compression progress" />
          </div>
          <UiButton @click="requestCancel">Cancel</UiButton>
        </div>
        <UiButton v-else :variant="result ? 'default' : 'primary'" class="self-start" @click="onCompress">
          {{ result ? 'Compress again' : 'Compress' }}
        </UiButton>

        <div v-if="result" class="flex items-center gap-4 border-t border-line pt-5" role="status">
          <div class="flex-1">
            <p v-if="result.noopReason" class="text-lg font-semibold">This PDF can't get smaller this way</p>
            <p v-else class="text-lg font-semibold tabular-nums">
              {{ savingsPct }}% smaller: {{ formatBytes(result.originalSize) }} to {{ formatBytes(result.compressedSize) }}
            </p>
            <p class="mt-0.5 text-sm text-fg-dim">{{ resultNote }}</p>
          </div>
          <UiButton v-if="!result.noopReason" variant="primary" @click="onSaveResult">Save a copy…</UiButton>
        </div>
      </div>
    </div>

    <div
      v-if="isOver && !running"
      class="pointer-events-none fixed inset-x-3 top-24 bottom-3 grid place-items-center rounded-card border-2 border-dashed border-accent bg-accent-soft"
    >
      <p class="text-lg font-semibold text-accent-ink">Drop to compress this file</p>
    </div>
  </section>
</template>

<style scoped>
.compress-progress {
  display: block;
  width: 100%;
  height: 6px;
  appearance: none;
}
.compress-progress::-webkit-progress-bar {
  background: var(--color-active);
  border-radius: 3px;
}
.compress-progress::-webkit-progress-value {
  background: var(--color-accent);
  border-radius: 3px;
}
</style>
