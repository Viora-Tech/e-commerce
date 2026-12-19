import { readFileSync } from 'node:fs'
import path from 'node:path'
import { ACCENT_PRESETS, deriveAccentPalette, KIT_PALETTE } from '@commerce/core/admin-accent'
import { describe, expect, it } from 'vitest'
import { contrastRatio } from '../../../packages/core/src/theme/vars'
import { avatarTint } from '../src/lib/avatar-tint'
import { buildPalette, nativeColor, type Palette, paletteVars } from '../src/lib/palette'

const SCHEMES = ['light', 'dark'] as const
const ACCENTS = [null, ...ACCENT_PRESETS.map((p) => p.hex), '#c6f135', '#ffe066']

/** A see-through colour as it looks over a solid one. */
function over(color: string, base: string): string {
  const m = /^rgba\((\d+),(\d+),(\d+),([\d.]+)\)$/.exec(color)
  if (!m) return color
  const n = Number.parseInt(base.slice(1), 16)
  const under = [(n >> 16) & 255, (n >> 8) & 255, n & 255]
  const a = Number(m[4])
  const mix = under.map((u, i) => Math.round(Number(m[i + 1]) * a + u * (1 - a)))
  return `#${mix.map((v) => v.toString(16).padStart(2, '0')).join('')}`
}

describe('buildPalette', () => {
  it('takes the accent from the admin derivation', () => {
    const set = deriveAccentPalette('#2563eb')
    for (const scheme of SCHEMES) {
      const p = buildPalette('#2563eb', scheme)
      expect(p.accent).toBe(set[scheme].primary)
      expect(p['on-accent']).toBe(set[scheme].primaryForeground)
      expect(p['accent-tint']).toBe(set[scheme].primaryTint)
    }
  })

  it('is neutral with no accent: near-black in light, near-white in dark', () => {
    expect(buildPalette(null, 'light').accent).toBe(KIT_PALETTE.light.primary)
    expect(buildPalette(null, 'dark').accent).toBe(KIT_PALETTE.dark.primary)
  })

  it('gives React Native colours it can read', () => {
    expect(nativeColor('rgb(95 191 135 / 0.12)')).toBe('rgba(95,191,135,0.12)')
    expect(nativeColor('#2563eb')).toBe('#2563eb')
    for (const accent of ACCENTS) {
      for (const scheme of SCHEMES) {
        for (const value of Object.values(buildPalette(accent, scheme))) {
          expect(value).toMatch(/^(#[0-9a-f]{6}|rgba\(\d+,\d+,\d+,[\d.]+\))$/)
        }
      }
    }
  })

  it('keeps the accent visible on the surface it sits on, for every accent', () => {
    for (const accent of ACCENTS) {
      for (const scheme of SCHEMES) {
        const p = buildPalette(accent, scheme)
        // The label and go button on a black card, and the count on the open filter pill.
        expect(contrastRatio(p['night-accent'], p.night)).toBeGreaterThanOrEqual(3)
        expect(contrastRatio(p['night-accent'], p.tile)).toBeGreaterThanOrEqual(3)
        // Thin lines on a card.
        expect(contrastRatio(p.graph, p.surface)).toBeGreaterThanOrEqual(3)
      }
    }
  })

  it('reads at 4.5:1 for every word and chip, in both looks', () => {
    for (const scheme of SCHEMES) {
      const p = buildPalette(null, scheme)
      const pairs: [keyof Palette, keyof Palette][] = [
        ['ink', 'canvas'],
        ['muted', 'canvas'],
        ['muted', 'surface'],
        ['ok', 'canvas'],
        ['bad', 'surface'],
        ['on-strong', 'strong'],
        ['on-tile', 'tile'],
        ['on-night', 'night'],
        ['night-muted', 'night'],
        ['on-bar-pill', 'bar-pill'],
        ['on-accent', 'accent'],
        ['on-night-accent', 'night-accent'],
        ['on-strong-accent', 'strong-accent'],
      ]
      for (const [word, box] of pairs) {
        expect(
          contrastRatio(p[word], p[box]),
          `${scheme} ${word} on ${box}`,
        ).toBeGreaterThanOrEqual(4.5)
      }
      for (const tone of ['ok', 'warn', 'bad', 'info', 'idle'] as const) {
        const box = over(p[`${tone}-soft`], p.surface)
        expect(
          contrastRatio(p[`${tone}-ink`], box),
          `${scheme} ${tone} chip`,
        ).toBeGreaterThanOrEqual(4.5)
      }
      for (const name of ['Asha', 'Ravi', 'Meera', 'Arjun', 'Kabir', 'Zoya', 'Dev', 'Isha']) {
        const tint = avatarTint(name, scheme)
        expect(contrastRatio(tint.word, tint.box)).toBeGreaterThanOrEqual(4.5)
      }
    }
  })
})

describe('tailwind.config.js', () => {
  it('lists exactly the palette colours', () => {
    const config = readFileSync(path.resolve(import.meta.dirname, '../tailwind.config.js'), 'utf8')
    const list = /const COLORS = \[([\s\S]*?)\]/.exec(config)?.[1] ?? ''
    const names = [...list.matchAll(/'([^']+)'/g)].map((m) => `--c-${m[1]}`)
    expect(names.sort()).toEqual(Object.keys(paletteVars(buildPalette(null, 'light'))).sort())
  })
})
