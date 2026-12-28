// Undo/redo and "are there unsaved changes" for the open document.
//
// The document's edits are small plain data (page order, rotations, bookmarks,
// inserted texts), so each step is a full snapshot. Callers mutate the store as
// they like and call recordEdit() once when the gesture is finished — a drag is
// one step, not one per mouse move.

import { computed, ref } from 'vue'
import { dismissToast, toast } from '@/composables/useToast'
import { usePdfStore, type Bookmark, type TextAnnotation } from '@/stores/pdf'

interface EditState {
  pageOrder: number[]
  pageRotations: Record<number, number>
  bookmarks: Bookmark[]
  textAnnotations: TextAnnotation[]
  repeatTexts: TextAnnotation[]
}

const MAX_STEPS = 100

const steps = ref<string[]>([])
const position = ref(0)
// The snapshot that matches what's on disk, not its index: old steps are dropped
// from the front once the limit is reached.
const savedState = ref<string | null>(null)

const canUndo = computed(() => position.value > 0)
const canRedo = computed(() => position.value < steps.value.length - 1)
const isDirty = computed(() => steps.value.length > 0 && steps.value[position.value] !== savedState.value)

function snapshot(): string {
  const pdf = usePdfStore()
  const state: EditState = {
    pageOrder: pdf.pageOrder,
    pageRotations: pdf.pageRotations,
    bookmarks: pdf.bookmarks,
    textAnnotations: pdf.textAnnotations,
    repeatTexts: pdf.repeatTexts,
  }
  return JSON.stringify(state)
}

let undoToast: number | null = null

// Announces the edit just recorded, with a button that takes it back. The button
// always undoes the latest edit, so the toast goes away as soon as there's a newer one.
export function offerUndo(message: string): void {
  withdrawUndoOffer()
  undoToast = toast(message, '', { action: { label: 'Undo', run: undoEdit } })
}

function withdrawUndoOffer(): void {
  if (undoToast !== null) dismissToast(undoToast)
  undoToast = null
}

export function resetEditHistory(): void {
  withdrawUndoOffer()
  const initial = snapshot()
  steps.value = [initial]
  position.value = 0
  savedState.value = initial
}

export function clearEditHistory(): void {
  withdrawUndoOffer()
  steps.value = []
  position.value = 0
  savedState.value = null
}

export function recordEdit(): void {
  if (steps.value.length === 0) return
  const next = snapshot()
  if (next === steps.value[position.value]) return
  withdrawUndoOffer()
  const kept = steps.value.slice(0, position.value + 1)
  kept.push(next)
  steps.value = kept.slice(-MAX_STEPS)
  position.value = steps.value.length - 1
}

export function markSaved(): void {
  if (steps.value.length > 0) savedState.value = steps.value[position.value]
}

export function undoEdit(): boolean {
  if (!canUndo.value) return false
  position.value--
  restore(steps.value[position.value])
  return true
}

export function redoEdit(): boolean {
  if (!canRedo.value) return false
  position.value++
  restore(steps.value[position.value])
  return true
}

function restore(step: string): void {
  withdrawUndoOffer()
  usePdfStore().restoreEdits(JSON.parse(step) as EditState)
}

export function useEditHistory() {
  return { canUndo, canRedo, isDirty }
}
