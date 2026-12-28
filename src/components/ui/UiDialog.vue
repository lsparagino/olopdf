<script setup lang="ts">
// Modal on the native <dialog>: the browser traps focus, closes on Escape and
// puts focus back where it was.
import { ref, useId, watch } from 'vue'

defineProps<{ title: string }>()

const open = defineModel<boolean>('open', { required: true })
const dialogEl = ref<HTMLDialogElement | null>(null)
const titleId = useId()

watch(
  [open, dialogEl],
  ([isOpen, el]) => {
    if (!el) return
    if (isOpen && !el.open) el.showModal()
    else if (!isOpen && el.open) el.close()
  },
  { flush: 'post' },
)

function onMouseDown(e: MouseEvent) {
  // Only a press on the backdrop closes. A press inside that ends outside — while
  // selecting text in a field — must not.
  if (e.target === dialogEl.value) open.value = false
}
</script>

<template>
  <Teleport to="body">
    <dialog
      ref="dialogEl"
      :aria-labelledby="titleId"
      class="m-auto w-[min(420px,calc(100vw-32px))] rounded-card bg-panel p-0 text-fg shadow-float"
      @close="open = false"
      @mousedown="onMouseDown"
      @keydown.stop
    >
      <div v-if="open" class="flex flex-col gap-4 p-5">
        <h2 :id="titleId" class="text-lg font-semibold">{{ title }}</h2>
        <slot />
        <div class="flex justify-end gap-2">
          <slot name="actions" />
        </div>
      </div>
    </dialog>
  </Teleport>
</template>
