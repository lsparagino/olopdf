<script setup lang="ts">
import { computed } from 'vue'
import UiButton from '@/components/ui/UiButton.vue'
import UiDialog from '@/components/ui/UiDialog.vue'
import { answerConfirm, useConfirm } from '@/composables/useConfirm'

const { pending } = useConfirm()

const open = computed({
  get: () => pending.value !== null,
  set: (value) => {
    if (!value) answerConfirm('cancel')
  },
})
</script>

<template>
  <UiDialog v-model:open="open" :title="pending?.title ?? ''">
    <p class="text-sm text-fg-dim">{{ pending?.message }}</p>
    <template #actions>
      <UiButton variant="ghost" @click="answerConfirm('cancel')">Cancel</UiButton>
      <UiButton :variant="pending?.danger ? 'danger' : 'default'" @click="answerConfirm('confirm')">
        {{ pending?.confirmLabel }}
      </UiButton>
      <UiButton v-if="pending?.alternativeLabel" variant="primary" autofocus @click="answerConfirm('alternative')">
        {{ pending.alternativeLabel }}
      </UiButton>
    </template>
  </UiDialog>
</template>
