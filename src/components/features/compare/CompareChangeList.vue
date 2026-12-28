<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import type { DiffKind } from '@/composables/useCompareDiff'

export interface ChangeEntry {
  page: number
  groupId: number
  kind: DiffKind
  leftText: string
  rightText: string
  wholePage: boolean
}

const props = defineProps<{
  entries: ChangeEntry[]
  currentPage: number
  selected: ChangeEntry | null
  hoveredId: number | null
}>()

const emit = defineEmits<{ select: [entry: ChangeEntry]; hover: [groupId: number | null] }>()

const KIND_LABELS: Record<DiffKind, string> = { added: 'Added', removed: 'Removed', changed: 'Changed', same: '' }

const listEl = ref<HTMLElement | null>(null)

const pages = computed(() => {
  const out: Array<{ page: number; entries: ChangeEntry[] }> = []
  for (const e of props.entries) {
    const last = out[out.length - 1]
    if (last?.page === e.page) last.entries.push(e)
    else out.push({ page: e.page, entries: [e] })
  }
  return out
})
const heading = computed(() => {
  const n = props.entries.length
  const p = pages.value.length
  return `${n} ${n === 1 ? 'change' : 'changes'} on ${p} ${p === 1 ? 'page' : 'pages'}`
})

watch(
  () => props.selected,
  async () => {
    await nextTick()
    listEl.value?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest' })
  },
)
</script>

<template>
  <aside class="flex min-h-0 w-[280px] shrink-0 flex-col border-r border-line bg-panel" aria-label="Changes">
    <h2 class="flex h-10 shrink-0 items-center border-b border-line px-4 text-sm font-medium tabular-nums">{{ heading }}</h2>
    <div ref="listEl" class="min-h-0 flex-1 overflow-y-auto pb-2">
      <section v-for="p in pages" :key="p.page">
        <h3
          class="sticky top-0 z-10 bg-panel px-4 pt-3 pb-1 text-xs tabular-nums"
          :class="p.page === currentPage ? 'font-semibold text-accent-ink' : 'text-fg-mute'"
        >
          Page {{ p.page + 1 }}
        </h3>
        <ul class="px-2">
          <li v-for="e in p.entries" :key="e.groupId">
            <button
              type="button"
              class="flex w-full flex-col rounded-control px-2 py-1.5 text-left text-sm"
              :class="
                selected?.page === e.page && selected.groupId === e.groupId
                  ? 'bg-accent-soft'
                  : hoveredId === e.groupId && e.page === currentPage
                    ? 'bg-hover'
                    : 'hover:bg-hover'
              "
              :aria-current="selected?.page === e.page && selected.groupId === e.groupId"
              @click="emit('select', e)"
              @mouseenter="emit('hover', e.page === currentPage ? e.groupId : null)"
              @mouseleave="emit('hover', null)"
            >
              <span class="flex items-center gap-1.5 text-xs text-fg-dim">
                <span class="kind-dot" :class="e.kind" aria-hidden="true" />
                {{ KIND_LABELS[e.kind] }}
              </span>
              <span v-if="e.wholePage" class="text-fg">The whole page</span>
              <template v-else-if="e.leftText || e.rightText">
                <del v-if="e.leftText" class="line-clamp-2 break-words text-fg-dim">{{ e.leftText }}</del>
                <ins v-if="e.rightText" class="line-clamp-2 break-words no-underline">{{ e.rightText }}</ins>
              </template>
              <span v-else class="text-fg">This area looks different</span>
            </button>
          </li>
        </ul>
      </section>
    </div>
  </aside>
</template>

<style scoped>
.kind-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--color-diff-changed);
}
.kind-dot.added {
  background: var(--color-diff-added);
}
.kind-dot.removed {
  background: var(--color-diff-removed);
}
</style>
