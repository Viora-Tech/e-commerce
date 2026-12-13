/**
 * A Blocks theme section's tone: `base` paints with the page colours; `inverse` paints with the
 * accent (`--primary` behind `--primary-foreground`), as an announcement bar does. Colour
 * overrides set after these still win. Pure.
 */
import type { CSSProperties } from 'react'

export type SectionTone = 'base' | 'inverse'

export function toneVars(tone: SectionTone | undefined): CSSProperties {
  if (tone !== 'inverse') return {}
  return {
    '--background': 'var(--primary)',
    '--foreground': 'var(--primary-foreground)',
    '--muted-foreground': 'color-mix(in oklab, var(--primary-foreground) 80%, transparent)',
    color: 'var(--primary-foreground)',
  } as CSSProperties
}
