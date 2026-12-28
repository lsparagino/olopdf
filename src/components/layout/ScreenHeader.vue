<script setup lang="ts">
import { ArrowLeft } from '@lucide/vue'
import { useRouter } from 'vue-router'
import UiButton from '@/components/ui/UiButton.vue'

defineProps<{ title: string }>()

const router = useRouter()
</script>

<template>
  <header class="flex h-12 shrink-0 items-center gap-2 border-b border-line bg-panel px-2">
    <UiButton variant="ghost" icon title="Back to start" @click="router.push({ name: 'welcome' })">
      <ArrowLeft :size="16" aria-hidden="true" />
    </UiButton>
    <h1 class="text-base font-semibold">{{ title }}</h1>
    <div class="ml-auto flex items-center gap-2">
      <slot />
    </div>
  </header>
</template>
