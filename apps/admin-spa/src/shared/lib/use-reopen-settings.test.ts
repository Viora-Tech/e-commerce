import { describe, expect, it } from 'vitest'
import { reopensSettings } from './use-reopen-settings'

describe('settings panel reopens on a pick', () => {
  const footer = { index: 0, zone: 'footer' }

  it('opens for a new pick and for the same block picked again', () => {
    expect(reopensSettings(null, footer)).toBe(true)
    expect(reopensSettings(footer, { index: 1, zone: 'footer' })).toBe(true)
    // A second click on the same block dispatches a fresh selector object.
    expect(reopensSettings(footer, { ...footer })).toBe(true)
  })

  it('stays as it is when nothing new was picked', () => {
    expect(reopensSettings(footer, footer)).toBe(false)
    expect(reopensSettings(footer, null)).toBe(false)
    expect(reopensSettings(undefined, undefined)).toBe(false)
  })
})
