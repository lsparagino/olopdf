<script setup lang="ts">
type Variant = 'primary' | 'default' | 'ghost' | 'danger'
type Size = 'md' | 'sm'

const {
  variant = 'default',
  size = 'md',
  icon = false,
  pressed = undefined,
  disabled = false,
} = defineProps<{
  variant?: Variant
  size?: Size
  // Square button holding only an icon. Give it a `title`: it doubles as the label.
  icon?: boolean
  // Set for toggles only, so screen readers announce the state.
  pressed?: boolean
  disabled?: boolean
  title?: string
}>()

const VARIANTS: Record<Variant, string> = {
  primary: 'bg-accent text-on-accent enabled:hover:bg-accent-strong',
  default: 'border border-line bg-surface text-fg enabled:hover:bg-hover enabled:active:bg-active',
  ghost: 'text-fg-dim enabled:hover:bg-hover enabled:hover:text-fg enabled:active:bg-active',
  danger: 'bg-danger text-on-danger enabled:hover:bg-danger-strong',
}
</script>

<template>
  <button
    type="button"
    class="inline-flex shrink-0 items-center justify-center gap-2 rounded-control text-sm font-medium whitespace-nowrap transition-colors duration-150 disabled:opacity-45"
    :class="[
      pressed ? 'bg-accent-soft text-accent-ink' : VARIANTS[variant],
      size === 'sm' ? 'h-7' : 'h-8',
      icon ? (size === 'sm' ? 'w-7' : 'w-8') : size === 'sm' ? 'px-2.5' : 'px-3',
    ]"
    :disabled="disabled"
    :title="title"
    :aria-label="icon ? title : undefined"
    :aria-pressed="pressed"
  >
    <slot />
  </button>
</template>
