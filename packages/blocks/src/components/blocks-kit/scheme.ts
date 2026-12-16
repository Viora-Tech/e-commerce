/**
 * A Blocks section's colour scheme (Waimers' `color_scheme`): the section wears the theme's
 * `.color-<id>` class (its `--color-*` values, from `themeToCss` or an imported theme's own
 * css-variables) and re-reads the Blocks colour variables from them on its own box, so every
 * group and block inside paints with that scheme. Same variables as `SCHEME_BRIDGE_VARS` in core
 * (a test keeps them equal). Pure.
 */
import type { CSSProperties } from 'react'
import { blocksKitContent as copy } from '../../data/blocks-kit'

/** Blocks colour variable → the scheme variable it reads. */
export const SCHEME_BRIDGE: Readonly<Record<string, string>> = {
  '--background': 'var(--color-bg)',
  '--foreground': 'var(--color-ink)',
  '--muted-foreground': 'var(--color-muted)',
  '--muted': 'var(--color-surface)',
  '--primary': 'var(--color-brand)',
  '--primary-foreground': 'var(--color-on-brand)',
  '--border': 'var(--color-line)',
  '--input': 'var(--color-line)',
  '--ring': 'var(--color-accent)',
  '--button': 'var(--color-button,var(--color-brand))',
  '--button-foreground': 'var(--color-on-button,var(--color-on-brand))',
}

const SCHEME_ID = /^[a-z0-9-]{1,40}$/

/** The class and variables a section box wears for `scheme`; nothing for "same as the page". */
export function schemeBox(scheme: unknown): { className: string; style: CSSProperties } {
  if (typeof scheme !== 'string' || !SCHEME_ID.test(scheme)) return { className: '', style: {} }
  return { className: `color-${scheme}`, style: { ...SCHEME_BRIDGE } as CSSProperties }
}

/** The "Colour scheme" select: the page's own colours, then each scheme by name. */
export function schemeField(section?: string) {
  return {
    type: 'select' as const,
    label: copy.scheme.label,
    ...(section ? { section } : {}),
    options: [
      { label: copy.scheme.page, value: '' },
      ...Object.entries(copy.scheme.names).map(([value, label]) => ({ label, value })),
    ],
  }
}
