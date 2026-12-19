/** SOURCE OF TRUTH: cart drawer theme colours tests — WHAT: colours read from an imported theme's colour schemes / WHY: the drawer should match a Shopify theme without setup */
import { describe, expect, it } from 'vitest'
import { defaultTheme } from '../theme/schema'
import { applyLayout } from './presets'
import { defaultCartDrawerConfig, parseCartDrawerConfig } from './schemas'
import { drawerThemeFromLiquid, drawerThemeFromTheme } from './theme-colours'

const own = drawerThemeFromTheme(defaultTheme)

describe('drawerThemeFromLiquid', () => {
  it('reads the first colour scheme through the scheme group roles', () => {
    const schema = [
      {
        settings: [
          {
            type: 'color_scheme_group',
            id: 'color_schemes',
            definition: [{ id: 'button', default: '#000000' }],
            role: { background: 'background', text: 'text', primary_button: 'button' },
          },
        ],
      },
    ]
    const settings = {
      colors_success: '#1F9254',
      color_schemes: {
        'scheme-1': {
          settings: {
            background: '#ffffff',
            text: '#1f1f21',
            text_muted: '#6b6b6e',
            line: '#e5e5e5',
            button: '#6c3baa',
            button_text: '#fff',
          },
        },
      },
    }
    expect(drawerThemeFromLiquid(settings, schema, own)).toMatchObject({
      background: '#ffffff',
      text: '#1f1f21',
      muted: '#6b6b6e',
      line: '#e5e5e5',
      accent: '#6c3baa',
      accentText: '#ffffff',
      savings: '#1f9254',
      font: null,
    })
  })

  it('falls back to flat settings, then mixes muted and line from text', () => {
    const t = drawerThemeFromLiquid(
      { colors_background_1: '#fafafa', colors_text: '#111111' },
      [],
      own,
    )
    expect(t.background).toBe('#fafafa')
    expect(t.accent).toBe('#111111')
    expect(t.accentText).toBe('#fafafa')
    expect(t.muted).toContain('color-mix')
  })
})

describe('applyLayout', () => {
  const on = (c: ReturnType<typeof defaultCartDrawerConfig>, k: string) =>
    c.sections.find((s) => s.key === k)?.enabled

  it('Minimal keeps only the lines, totals and Checkout', () => {
    const c = applyLayout(defaultCartDrawerConfig(), 'minimal')
    expect(on(c, 'rewards')).toBe(false)
    expect(on(c, 'upsells')).toBe(false)
    expect(on(c, 'lineItems')).toBe(true)
    expect(c.settings.layout).toBe('minimal')
  })

  it('Upsell-first puts the upsells above the lines, and back again', () => {
    const first = applyLayout(defaultCartDrawerConfig(), 'upsellFirst')
    const keys = first.sections.map((s) => s.key)
    expect(keys.indexOf('upsells')).toBeLessThan(keys.indexOf('lineItems'))
    const back = applyLayout(first, 'classic').sections.map((s) => s.key)
    expect(back.indexOf('upsells')).toBeGreaterThan(back.indexOf('lineItems'))
  })

  it('Side panel puts the upsells beside the drawer', () => {
    expect(applyLayout(defaultCartDrawerConfig(), 'side').upsells.placement).toBe('side')
  })
})

describe('saved colours', () => {
  it('are dropped on read, so the theme wins', () => {
    const c = parseCartDrawerConfig({ design: { preset: 'night', background: '#000000' } })
    expect(c?.design).toEqual({ overlayOpacity: 40 })
  })
})
