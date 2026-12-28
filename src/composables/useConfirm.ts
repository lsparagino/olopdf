import { ref } from 'vue'

export interface ConfirmOptions {
  title: string
  message: string
  confirmLabel: string
  // Offers a middle way between going ahead and backing out, e.g. "Save".
  alternativeLabel?: string
  danger?: boolean
}

export type ConfirmAnswer = 'confirm' | 'alternative' | 'cancel'

interface PendingConfirm extends ConfirmOptions {
  answer: (value: ConfirmAnswer) => void
}

const pending = ref<PendingConfirm | null>(null)

export function useConfirm() {
  return { pending }
}

export function confirmAction(options: ConfirmOptions): Promise<ConfirmAnswer> {
  // One question at a time: a newer one takes the place of an unanswered one.
  answerConfirm('cancel')
  return new Promise((resolve) => {
    pending.value = { ...options, answer: resolve }
  })
}

export function answerConfirm(value: ConfirmAnswer): void {
  const current = pending.value
  pending.value = null
  current?.answer(value)
}
