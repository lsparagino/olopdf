import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.stubGlobal('window', { require: () => ({}) })
const { recordEdit, redoEdit, resetEditHistory, markSaved, undoEdit, useEditHistory } = await import('@/composables/useEditHistory')
const { usePdfStore } = await import('@/stores/pdf')

const { canUndo, canRedo, isDirty } = useEditHistory()

describe('edit history', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    usePdfStore().pageOrder = [0, 1, 2]
    resetEditHistory()
  })

  it('takes edits back and brings them again', () => {
    const pdf = usePdfStore()
    pdf.deletePageAt(1)
    recordEdit()
    expect(pdf.pageOrder).toEqual([0, 2])
    undoEdit()
    expect(pdf.pageOrder).toEqual([0, 1, 2])
    expect(canRedo.value).toBe(true)
    redoEdit()
    expect(pdf.pageOrder).toEqual([0, 2])
  })

  it('knows there is nothing to save after undoing back to the saved state', () => {
    const pdf = usePdfStore()
    pdf.movePageOrder(0, 3)
    recordEdit()
    expect(isDirty.value).toBe(true)
    markSaved()
    expect(isDirty.value).toBe(false)
    undoEdit()
    expect(isDirty.value).toBe(true)
    redoEdit()
    expect(isDirty.value).toBe(false)
  })

  it('ignores an edit that changed nothing', () => {
    recordEdit()
    expect(canUndo.value).toBe(false)
  })
})

describe('deletePageAt', () => {
  it('stays on the page being read when an earlier one goes', () => {
    setActivePinia(createPinia())
    const pdf = usePdfStore()
    pdf.pageOrder = [0, 1, 2, 3]
    pdf.setCurrentPage(3)
    pdf.deletePageAt(0)
    expect(pdf.pageOrder[pdf.currentPage]).toBe(3)
  })
})
