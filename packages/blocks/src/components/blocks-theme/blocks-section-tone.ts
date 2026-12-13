/**
 * A Blocks theme section's tone: `base` paints with the page colours; `inverse` paints with the
 * accent (`--primary` behind `--primary-foreground`), as an announcement bar does; `media`
 * paints light words over a darkened picture (a hero with a background image). Colour
 * overrides set after these still win. Pure.
 */
import type { CSSProperties } from 'react'

export type SectionTone = 'base' | 'inverse' | 'media'

export function toneVars(tone: SectionTone | undefined): CSSProperties {
  if (tone === 'media')
    return {
      '--foreground': '#ffffff',
      '--muted-foreground': 'rgb(255 255 255 / 0.85)',
      '--border': 'rgb(255 255 255 / 0.7)',
      '--muted': 'rgb(255 255 255 / 0.12)',
      color: '#ffffff',
    } as CSSProperties
  if (tone !== 'inverse') return {}
  return {
    '--background': 'var(--primary)',
    '--foreground': 'var(--primary-foreground)',
    '--muted-foreground': 'color-mix(in oklab, var(--primary-foreground) 80%, transparent)',
    color: 'var(--primary-foreground)',
  } as CSSProperties
}
