<script setup lang="ts">
import { CircleAlert, CircleCheck, Info, TriangleAlert, X } from '@lucide/vue'
import type { Component } from 'vue'
import { dismissToast, useToast, type ToastItem, type ToastKind } from '@/composables/useToast'

const { toasts } = useToast()

const ICONS: Record<ToastKind, Component> = {
  '': Info,
  success: CircleCheck,
  warn: TriangleAlert,
  error: CircleAlert,
}
const TONES: Record<ToastKind, string> = {
  '': 'bg-surface text-fg',
  success: 'bg-surface text-fg',
  warn: 'bg-warn-soft text-warn-ink',
  error: 'bg-danger-soft text-danger-ink',
}

// A leaving toast goes position:absolute so the rest can slide into its slot,
// but in this bottom-anchored flex column an absolute child snaps to the
// container's start. Pin it where it was, measured from the bottom edge.
function pinLeavingToast(el: Element): void {
  const toastEl = el as HTMLElement
  const stack = toastEl.parentElement
  if (!stack) return
  toastEl.style.bottom = `${stack.clientHeight - toastEl.offsetTop - toastEl.offsetHeight}px`
  toastEl.style.left = `${toastEl.offsetLeft}px`
  toastEl.style.width = `${toastEl.offsetWidth}px`
}

function onAction(t: ToastItem) {
  dismissToast(t.id)
  t.action?.run()
}
</script>

<template>
  <!-- bottom-14 keeps the stack clear of the status bars. -->
  <TransitionGroup
    tag="div"
    name="toast"
    class="pointer-events-none fixed bottom-14 left-1/2 z-[100] flex w-[min(560px,calc(100%-48px))] -translate-x-1/2 flex-col items-center gap-2"
    @before-leave="pinLeavingToast"
  >
    <!-- Only toasts with something to press take clicks; the rest must not block
         what's underneath. -->
    <div
      v-for="t in toasts"
      :key="t.id"
      class="flex max-w-full items-start gap-2.5 rounded-card py-2.5 pr-3 pl-3 text-sm shadow-float"
      :class="[TONES[t.kind], t.sticky || t.action ? 'pointer-events-auto' : 'pointer-events-none']"
      :role="t.kind === 'error' ? 'alert' : 'status'"
    >
      <component
        :is="ICONS[t.kind]"
        :size="16"
        class="mt-px shrink-0"
        :class="{ 'text-success-ink': t.kind === 'success' }"
        aria-hidden="true"
      />
      <span class="min-w-0 break-words whitespace-pre-line select-text">{{ t.message }}</span>
      <button
        v-if="t.action"
        type="button"
        class="shrink-0 rounded-[4px] px-1.5 font-semibold text-accent-ink underline-offset-2 hover:underline"
        @click="onAction(t)"
      >
        {{ t.action.label }}
      </button>
      <button
        v-if="t.sticky"
        type="button"
        class="-mr-1 grid size-5 shrink-0 place-items-center rounded-[4px] hover:bg-fg/10"
        aria-label="Dismiss"
        @click="dismissToast(t.id)"
      >
        <X :size="14" aria-hidden="true" />
      </button>
    </div>
  </TransitionGroup>
</template>

<style scoped>
.toast-enter-active,
.toast-leave-active,
.toast-move {
  transition: opacity 0.2s var(--ease-out-soft), transform 0.2s var(--ease-out-soft);
}
.toast-enter-from,
.toast-leave-to {
  opacity: 0;
  transform: translateY(8px);
}
.toast-leave-active {
  position: absolute;
}
</style>
