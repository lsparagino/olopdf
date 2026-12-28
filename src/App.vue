<script setup lang="ts">
import TitleBar from '@/components/layout/TitleBar.vue'
import AppConfirm from '@/components/ui/AppConfirm.vue'
import AppLoading from '@/components/ui/AppLoading.vue'
import AppToast from '@/components/ui/AppToast.vue'
import { useAppUpdates } from '@/composables/useAppUpdates'
import { useUnsavedChangesGuard } from '@/composables/useUnsavedChanges'

useAppUpdates()
useUnsavedChangesGuard()
</script>

<template>
  <div class="flex h-full flex-col">
    <TitleBar />
    <main class="relative min-h-0 flex-1 overflow-hidden">
      <RouterView />
    </main>
    <AppToast />
    <AppLoading />
    <AppConfirm />
  </div>
</template>
