<script setup lang="ts">
import { LoaderCircle } from '@lucide/vue'
import { useLoading } from '@/composables/useLoading'

const { state } = useLoading()
</script>

<template>
  <Transition name="loading">
    <div v-if="state.visible" class="fixed inset-x-0 top-9 bottom-0 z-[90] grid place-items-center bg-bg/60" role="status">
      <div class="flex items-center gap-3 rounded-card bg-surface px-4 py-3 text-sm shadow-float">
        <LoaderCircle :size="18" class="animate-spin text-accent" aria-hidden="true" />
        {{ state.text }}
      </div>
    </div>
  </Transition>
</template>

<style scoped>
/* Input is blocked at once, but the panel waits a moment: most files open faster
 * than a flash of "Opening…" would take to read. */
.loading-enter-active {
  transition: opacity 0.15s var(--ease-out-soft) 0.2s;
}
.loading-leave-active {
  transition: opacity 0.1s var(--ease-out-soft);
}
.loading-enter-from,
.loading-leave-to {
  opacity: 0;
}
</style>
