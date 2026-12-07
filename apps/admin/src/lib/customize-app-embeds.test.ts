import { defaultTheme, EMI_EMBED } from '@commerce/core/theme'
import { describe, expect, it } from 'vitest'
import { sameThemeSettings } from './customize-app-embeds'

const emi = (enabled: boolean, settings: Record<string, unknown> = {}) => ({
  ...defaultTheme,
  appEmbeds: { [EMI_EMBED]: { enabled, settings } },
})
const installed = ['emi-pay-later']

describe('sameThemeSettings', () => {
  it('reads an embed switched on then off again as no change', () => {
    expect(sameThemeSettings(emi(false, { underPrice: true }), defaultTheme, installed)).toBe(true)
    expect(sameThemeSettings(emi(true), defaultTheme, installed)).toBe(false)
  })

  it('compares an embed both sides have as it is (a carried-over EMI switch turned off)', () => {
    expect(sameThemeSettings(emi(false), emi(true, { onCards: false }), installed)).toBe(false)
    expect(sameThemeSettings(emi(true), emi(true), installed)).toBe(true)
  })
})
