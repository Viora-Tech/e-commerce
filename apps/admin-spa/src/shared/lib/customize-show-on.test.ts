import { describe, expect, it } from 'vitest'
import { onlyScreen, screensOf, withScreens } from './customize-show-on'

const settingsFields = {
  settings: { objectFields: { advanced: { objectFields: { showOnMobile: {} } } } },
}
const styleFields = { style: { objectFields: { visibility: { objectFields: {} } } } }
const groupFields = { showOn: { type: 'select' } }
const computer = { computer: true, phone: false }
const both = { computer: true, phone: true }

describe('show on', () => {
  it('every block is on both until told otherwise, and both leaves nothing behind', () => {
    expect(screensOf({ id: 'a' }, undefined)).toEqual(both)
    const only = withScreens({ id: 'a' }, undefined, computer)
    expect(only).toEqual({ id: 'a', _showOn: 'computer' })
    expect(onlyScreen(only, undefined)).toBe('computer')
    expect(withScreens(only, undefined, both)).toEqual({ id: 'a' })
  })

  it('neither is Hide, and one button shows it again on that screen', () => {
    const hidden = withScreens({ id: 'a', _showOn: 'computer' }, undefined, {
      computer: false,
      phone: false,
    })
    expect(hidden).toEqual({ id: 'a', _hidden: true })
    expect(screensOf(hidden, undefined)).toEqual({ computer: false, phone: false })
    expect(withScreens(hidden, undefined, { computer: false, phone: true })).toEqual({
      id: 'a',
      _showOn: 'phone',
    })
  })

  it('a type with a setting of its own keeps it there', () => {
    const section = { id: 's', settings: { advanced: { anchorId: 'x', showOnMobile: false } } }
    expect(screensOf(section, settingsFields)).toEqual(computer)
    expect(withScreens(section, settingsFields, both).settings).toEqual({
      advanced: { anchorId: 'x', showOnMobile: true, showOnDesktop: true },
    })
    expect(withScreens({ id: 'c' }, styleFields, computer).style).toEqual({
      visibility: { mobile: false, tablet: true, desktop: true },
    })
    expect(onlyScreen({ id: 'g', showOn: 'phoneTablet' }, groupFields)).toBe('phone')
    expect(withScreens({ id: 'g', showOn: 'phone' }, groupFields, both).showOn).toBe('all')
  })
})
