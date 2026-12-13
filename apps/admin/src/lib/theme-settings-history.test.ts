import { defaultTheme, type Theme } from '@commerce/core/theme'
import { describe, expect, it } from 'vitest'
import { sameSettings, settingsInStep, themeSettingsOf } from './theme-settings-history'

const opened = defaultTheme as Theme
const edited = { ...opened, blocks: { ...(opened.blocks ?? {}), accent: '#E11D48' } } as Theme

describe('Theme settings in the undo history', () => {
  it('a step before any settings edit means the settings the editor opened with', () => {
    expect(settingsInStep(undefined, opened)).toBe(opened)
    expect(settingsInStep(edited, opened)).toBe(edited)
  })

  it('reads the settings a step carries, and nothing from anything else', () => {
    expect(themeSettingsOf({ themeSettings: edited, leftSideBarVisible: true })).toBe(edited)
    expect(themeSettingsOf({ leftSideBarVisible: true })).toBeUndefined()
    expect(themeSettingsOf(null)).toBeUndefined()
    expect(themeSettingsOf({ themeSettings: 'x' })).toBeUndefined()
  })

  it('compares settings by value', () => {
    expect(sameSettings(opened, structuredClone(opened))).toBe(true)
    expect(sameSettings(opened, edited)).toBe(false)
  })
})
