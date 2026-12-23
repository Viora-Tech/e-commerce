import { describe, expect, it } from 'vitest'
import { hideSuccess, SUCCESS_ID, savedKey, showSuccess, successNote } from '@/lib/success'

describe('success tick', () => {
  it('a newer tick is not closed by the older one’s timer', () => {
    showSuccess('saved')
    const first = successNote.get(SUCCESS_ID)
    showSuccess('deleted', { name: 'Mouse' })
    const second = successNote.get(SUCCESS_ID)
    expect(second?.key).toBe('deleted')
    expect(second?.vars).toEqual({ name: 'Mouse' })
    hideSuccess(first?.id ?? 0)
    expect(successNote.get(SUCCESS_ID)?.id).toBe(second?.id)
    hideSuccess(second?.id ?? 0)
    expect(successNote.get(SUCCESS_ID)).toBeNull()
  })

  it('names what a product save changed', () => {
    const none = { title: null, live: null, prices: [], stock: [] }
    expect(savedKey({ ...none, title: { from: 'a', to: 'b' } })).toBe('renamed')
    expect(savedKey({ ...none, stock: [1] })).toBe('stockSaved')
    expect(savedKey({ ...none, prices: [1] })).toBe('saved')
    expect(savedKey({ ...none, title: { from: 'a', to: 'b' }, stock: [1] })).toBe('saved')
    expect(savedKey({ ...none, live: true })).toBe('saved')
  })
})
