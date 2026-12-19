/** SOURCE OF TRUTH: design mode keys tests — WHAT: which keys pressed on the page are sent to the editor / WHY: typing in a field must never trigger a shortcut */
import { describe, expect, it } from 'vitest'
import { designKeyOf, isDesignKey } from './design-mode-messages'

const press = (key: string, extra: Partial<KeyboardEvent> = {}) => ({
  key,
  code: extra.code ?? '',
  ctrlKey: extra.ctrlKey ?? false,
  metaKey: extra.metaKey ?? false,
  shiftKey: extra.shiftKey ?? false,
  altKey: extra.altKey ?? false,
  repeat: extra.repeat ?? false,
})
const page = { editable: false, selection: false }

describe('designKeyOf', () => {
  it('forwards the editor shortcuts pressed on the page', () => {
    for (const p of [
      press('Delete'),
      press('Backspace'),
      press('Escape'),
      press('z', { ctrlKey: true, code: 'KeyZ' }),
      press('Z', { ctrlKey: true, shiftKey: true }),
      press('y', { metaKey: true }),
      press('d', { ctrlKey: true }),
      press('c', { ctrlKey: true }),
      press('v', { ctrlKey: true }),
      press('H', { ctrlKey: true, shiftKey: true }),
      press('ArrowUp', { altKey: true }),
      press('ArrowDown', { altKey: true }),
      press('/'),
      press('2'),
    ]) {
      expect(designKeyOf(p, page)?.type).toBe('theme-design:key')
    }
  })

  it('keeps the press details', () => {
    expect(designKeyOf(press('z', { ctrlKey: true, code: 'KeyZ' }), page)).toEqual({
      type: 'theme-design:key',
      key: 'z',
      code: 'KeyZ',
      ctrlKey: true,
      metaKey: false,
      shiftKey: false,
      altKey: false,
    })
  })

  it('leaves presses in a field to the page', () => {
    const field = { editable: true, selection: false }
    expect(designKeyOf(press('Delete'), field)).toBeNull()
    expect(designKeyOf(press('z', { ctrlKey: true }), field)).toBeNull()
    expect(designKeyOf(press('Escape'), field)).toBeNull()
  })

  it('leaves copy and delete to the page while text is selected', () => {
    const selected = { editable: false, selection: true }
    expect(designKeyOf(press('c', { ctrlKey: true }), selected)).toBeNull()
    expect(designKeyOf(press('Backspace'), selected)).toBeNull()
    expect(designKeyOf(press('Delete'), selected)).toBeNull()
    // Undo is still the editor's.
    expect(designKeyOf(press('z', { ctrlKey: true }), selected)).not.toBeNull()
  })

  it('leaves every other key to the page', () => {
    for (const p of [
      press('a'),
      press('Enter'),
      press('ArrowDown'),
      press(' '),
      press('Tab'),
      press('a', { ctrlKey: true }),
      press('r', { ctrlKey: true }),
      press('ArrowUp', { altKey: true, ctrlKey: true }),
      press('d', { altKey: true }),
      press('Delete', { repeat: true }),
    ]) {
      expect(designKeyOf(p, page)).toBeNull()
    }
  })
})

describe('isDesignKey', () => {
  it('accepts a forwarded key and rejects anything malformed', () => {
    const ok = designKeyOf(press('Delete'), page)
    expect(isDesignKey(ok)).toBe(true)
    expect(isDesignKey({ ...ok, ctrlKey: 'yes' })).toBe(false)
    expect(isDesignKey({ type: 'theme-design:key' })).toBe(false)
    expect(isDesignKey(null)).toBe(false)
  })
})
