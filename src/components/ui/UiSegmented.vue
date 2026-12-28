<script setup lang="ts" generic="T extends string">
// One choice out of a few, always visible. Built on radio inputs so arrow keys
// and screen readers work without extra code.
import { ref, useId, type Component } from 'vue'

export interface SegmentedOption<V extends string> {
  value: V
  label: string
  icon?: Component
  title?: string
}

const { options, label, iconOnly = false, disabled = false } = defineProps<{
  options: SegmentedOption<T>[]
  label: string
  iconOnly?: boolean
  disabled?: boolean
}>()

const model = defineModel<T>({ required: true })
const name = useId()

// A focused radio owns the arrow keys. After a mouse click they should go back to
// what they do on the screen — turning pages; keyboard users keep the focus.
const pressed = ref(false)
function onChange(e: Event) {
  if (pressed.value) (e.target as HTMLElement).blur()
  pressed.value = false
}
</script>

<template>
  <div role="radiogroup" :aria-label="label" class="inline-flex shrink-0 rounded-control border border-line bg-bg p-0.5">
    <label
      v-for="option in options"
      :key="option.value"
      :title="option.title ?? (iconOnly ? option.label : undefined)"
      class="relative inline-flex h-[26px] items-center justify-center gap-1.5 rounded-[4px] text-sm transition-colors duration-150 has-focus-visible:outline-2 has-focus-visible:outline-accent has-disabled:opacity-45"
      :class="[
        iconOnly ? 'w-8' : 'px-3',
        model === option.value ? 'bg-accent-soft font-medium text-accent-ink' : 'text-fg-dim hover:bg-hover hover:text-fg',
      ]"
    >
      <input
        v-model="model"
        type="radio"
        class="absolute inset-0 opacity-0"
        :name="name"
        :value="option.value"
        :disabled="disabled"
        :aria-label="iconOnly ? option.label : undefined"
        @pointerdown="pressed = true"
        @keydown="pressed = false"
        @change="onChange"
      />
      <component :is="option.icon" v-if="option.icon" :size="15" aria-hidden="true" />
      <span v-if="!iconOnly">{{ option.label }}</span>
    </label>
  </div>
</template>
