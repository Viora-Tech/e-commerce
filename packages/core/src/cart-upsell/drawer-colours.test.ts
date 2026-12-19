/** SOURCE OF TRUTH: cart drawer colours tests — WHAT: the saved colours over the theme's, and "Use theme colours" / WHY: a drawer nobody recoloured must look exactly like the theme */
import { describe, expect, it } from 'vitest'
import { defaultTheme } from '../theme/schema'
import { parseCartUpsellSettings } from './app-settings'
import {
  DrawerColoursSchema,
  drawerColoursActive,
  themeDrawerColours,
  withDrawerColours,
} from './drawer-colours'
import { drawerThemeFromTheme } from './theme-colours'

const theme = drawerThemeFromTheme(defaultTheme)

describe('withDrawerColours', () => {
  it('keeps the theme exactly when nothing is saved', () => {
    expect(withDrawerColours(theme, undefined)).toBe(theme)
    expect(withDrawerColours(theme, null)).toBe(theme)
  })

  it('keeps the theme exactly while "Use theme colours" is on', () => {
    const colours = DrawerColoursSchema.parse({ useTheme: true, button: '#1e3a8a' })
    expect(withDrawerColours(theme, colours)).toBe(theme)
    expect(drawerColoursActive(colours)).toBe(false)
  })

  it('lays the four colours over the theme when the switch is off', () => {
    const colours = DrawerColoursSchema.parse({
      useTheme: false,
      button: '#1E3A8A',
      buttonText: '#ffffff',
      savings: '#059669',
      background: '#fffdf7',
    })
    const next = withDrawerColours(theme, colours)
    expect(next).toEqual({
      ...theme,
      accent: '#1e3a8a',
      accentText: '#ffffff',
      savings: '#059669',
      background: '#fffdf7',
    })
    // Text, lines, font and corners stay the theme's.
    expect(next.text).toBe(theme.text)
    expect(next.line).toBe(theme.line)
    expect(next.font).toBe(theme.font)
    expect(theme.accent).not.toBe('#1e3a8a')
  })

  it('keeps the theme colour for any colour left unset', () => {
    const colours = DrawerColoursSchema.parse({ useTheme: false, button: '#123456' })
    const next = withDrawerColours(theme, colours)
    expect(next.accent).toBe('#123456')
    expect(next.accentText).toBe(theme.accentText)
    expect(next.background).toBe(theme.background)
  })

  it('reads the theme values the Settings page prefills', () => {
    expect(themeDrawerColours(theme)).toEqual({
      button: theme.accent,
      buttonText: theme.accentText,
      savings: theme.savings,
      background: theme.background,
    })
  })
})

describe('cart upsell settings colours', () => {
  it('is absent by default and a bad value reads as absent without losing the rest', () => {
    expect(parseCartUpsellSettings({}).colours).toBeUndefined()
    const s = parseCartUpsellSettings({
      colours: { useTheme: false, button: 'red' },
      combinesWith: { products: true },
    })
    expect(s.colours).toBeUndefined()
    expect(s.combinesWith.products).toBe(true)
  })

  it('rejects anything but #rrggbb', () => {
    expect(DrawerColoursSchema.safeParse({ button: 'rgb(0,0,0)' }).success).toBe(false)
    expect(DrawerColoursSchema.safeParse({ button: '#abc' }).success).toBe(false)
  })
})
