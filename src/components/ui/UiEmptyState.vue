<script setup lang="ts">
import type { Component } from 'vue'

defineProps<{ icon: Component; title: string; hint?: string }>()
</script>

<template>
  <div class="flex flex-col items-center gap-1 text-center">
    <component :is="icon" :size="28" :stroke-width="1.5" class="mb-2 text-fg-mute" aria-hidden="true" />
    <p class="text-base font-medium">{{ title }}</p>
    <p v-if="hint" class="max-w-[44ch] text-sm text-fg-mute">{{ hint }}</p>
    <div v-if="$slots.default" class="mt-4 flex gap-2">
      <slot />
    </div>
  </div>
</template>
