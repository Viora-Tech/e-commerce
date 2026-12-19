/** SOURCE OF TRUTH: Waimers Blocks tokens tests — WHAT: the Waimers colours, shape and fonts on the Blocks theme / WHY: the theme must match the live shop */
import { describe, expect, it } from 'vitest'
import { blocksTokenVars, SCHEME_BRIDGE_VARS } from './blocks-tokens'
import { blocksShellCss, themeToCss } from './css'
import { defaultTheme, parseTheme } from './schema'
import { WAIMERS_BLOCKS_TOKENS, WAIMERS_SCHEMES, waimersLook } from './waimers-blocks'

describe('Waimers on the Blocks tokens', () => {
  it('reads every colour from the colour scheme, keeps shape and fonts', () => {
    const vars = blocksTokenVars(WAIMERS_BLOCKS_TOKENS)
    expect(vars['--background']).toBe('var(--color-bg)')
    expect(vars['--primary']).toBe('var(--color-brand)')
    expect(vars['--border']).toBe('var(--color-line)')
    expect(vars['--radius']).toBe('0.75rem')
    expect(vars['--font-heading']).toContain('jakarta')
    expect(vars['--font-body']).toContain('jakarta')
    expect(vars['--bk-wide']).toBe('100rem')
  })

  it('re-reads the Blocks colours inside every scheme class', () => {
    const css = themeToCss({ ...defaultTheme, blocks: WAIMERS_BLOCKS_TOKENS })
    for (const { id } of WAIMERS_SCHEMES) {
      const rule = css.match(new RegExp(`\\.color-${id}\\{[^}]*\\}`))?.[0] ?? ''
      expect(rule).toContain('--background:var(--color-bg)')
      expect(rule).toContain('--primary-foreground:var(--color-on-brand)')
    }
  })

  it('leaves the scheme classes alone for a theme on its own colours', () => {
    const css = themeToCss(defaultTheme)
    expect(css).not.toContain('--background:var(--color-bg)')
  })

  it('lists the five Zero Drift schemes by name', () => {
    expect(WAIMERS_SCHEMES.map((s) => s.name)).toEqual([
      'White',
      'Night',
      'Charcoal',
      'Purple',
      'Mist',
    ])
  })

  it('reads older Blocks tokens without the switch as their own colours', () => {
    const { useSchemes: _, ...older } = WAIMERS_BLOCKS_TOKENS
    const theme = parseTheme({ ...defaultTheme, blocks: older })
    expect(theme.blocks?.useSchemes).toBe(false)
    expect(Object.keys(SCHEME_BRIDGE_VARS)).toHaveLength(11)
    // Nor the Wide box and solid buttons, added later still.
    const { wideWidth: _w, wideSides: _s, ...plain } = older
    const css = blocksShellCss({ ...defaultTheme, blocks: { ...plain, useSchemes: true } }) ?? ''
    expect(css).not.toContain('--bk-wide')
    expect(css).not.toContain('--color-button:')
  })

  it('is dark until the shopper picks light, and stays a valid theme', () => {
    const look = waimersLook({ ...defaultTheme, customCss: '.a{}' })
    expect(look.darkMode.default).toBe('dark')
    expect(look.customCss).toBe('.a{}')
    // `parseTheme` falls back to the default theme when anything is off.
    expect(parseTheme(look)).toEqual(look)
  })

  it('gives every scheme its own solid button, inside an imported page too', () => {
    const look = waimersLook()
    expect(themeToCss(look)).toContain('--color-button:#6C3BAA')
    const shell = blocksShellCss(look) ?? ''
    expect(shell).toContain('.color-scheme-2{--color-button:#6C3BAA;--color-on-button:#FFFFFF}')
    expect(shell).toContain('.color-scheme-4{--color-button:#FFFFFF;--color-on-button:#6C3BAA}')
  })
})
