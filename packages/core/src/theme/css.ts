import { blocksTokenVars, SCHEME_BRIDGE_VARS, wideVars } from './blocks-tokens'
import type { Theme } from './schema'
import {
  cssVarsToDeclarations,
  schemeFor,
  schemeVars,
  solidButtonVars,
  themeColorVars,
  themeLayoutVars,
} from './vars'

// An imported theme's reveal script moves every heading, which would trap a card title's link
// (it stretches over the whole card) inside the title.
const CARD_TITLE_STILL =
  '[data-slot=product-card] h3,[data-slot=product-card] .heading-rise__inner{translate:none!important}'

/**
 * The Blocks tokens an imported (Liquid) theme's page is missing when Blocks sections sit in it
 * (a theme converted section by section: `blocks` set, `useSchemes` on). Its own css-variables
 * give the colour schemes and the fonts, so only the colour bridge, the corners, the border width,
 * the Wide box and the schemes' solid buttons are added; every other imported theme gets nothing.
 */
export function blocksShellCss(theme: Theme): string | null {
  if (!theme.blocks?.useSchemes) return null
  const { '--radius': radius = '', '--border-width': border = '' } = blocksTokenVars(theme.blocks)
  const bridge = cssVarsToDeclarations({ ...SCHEME_BRIDGE_VARS })
  const schemes = theme.schemes.map((s) => `.color-${s.id}`).join(',')
  const root = {
    '--radius': radius,
    '--border-width': border,
    ...wideVars(theme.blocks),
    ...solidButtonVars(schemeFor(theme, 'light')),
  }
  const solid = theme.schemes.map((s) => {
    const vars = cssVarsToDeclarations(solidButtonVars(s))
    return vars ? `.color-${s.id}{${vars}}` : ''
  })
  return [
    `:root{${bridge};${cssVarsToDeclarations(root)}}`,
    schemes ? `${schemes}{${bridge}}` : '',
    ...solid,
    CARD_TITLE_STILL,
  ].join('')
}

export type ThemeMode = 'light' | 'dark' | 'system'

/**
 * CSS for a store's theme. Light tokens on :root; dark tokens under
 * [data-theme=dark] and, for the "system" state, prefers-color-scheme.
 * Every scheme also gets a .color-<id> class so a section can be dark on a light page.
 *
 * Every value comes from the same functions as `themeToCssVars`, which the admin's
 * live preview applies, so what the editor shows is what the storefront renders.
 */
export function themeToCss(theme: Theme): string {
  const light = cssVarsToDeclarations({
    ...themeLayoutVars(theme),
    ...themeColorVars(theme, 'light'),
  })
  const dark = cssVarsToDeclarations(themeColorVars(theme, 'dark'))

  // A section wearing a scheme paints itself with it (Zero Drift's css-variables.liquid).
  // A Blocks theme on colour schemes re-reads its colours inside every scheme (`useSchemes`).
  const bridge = theme.blocks?.useSchemes ? SCHEME_BRIDGE_VARS : {}
  const perScheme = theme.schemes
    .map(
      (s) =>
        `.color-${s.id}{${cssVarsToDeclarations({ ...schemeVars(s), ...bridge })};background-color:var(--color-bg);color:var(--color-ink)}`,
    )
    .join('')
  // In dark mode a section wearing the light scheme swaps to the dark one, like the root.
  const darkScheme = theme.schemes.find((s) => s.id === theme.darkScheme)
  const swap =
    theme.darkMode.enabled && theme.lightScheme !== theme.darkScheme && darkScheme
      ? `.color-${theme.lightScheme}{${cssVarsToDeclarations({ ...schemeVars(darkScheme), ...bridge })}}`
      : null
  // With dark mode off the "dark" vars are the light ones (a stale data-theme=dark
  // cookie must still read as light), and the page must not claim a dark scheme.
  const scheme = theme.darkMode.enabled ? 'dark' : 'light'
  return [
    `:root{${light};color-scheme:light}`,
    `:root[data-theme=dark]{${dark};color-scheme:${scheme}}`,
    `@media (prefers-color-scheme:dark){:root:not([data-theme=light]){${dark};color-scheme:${scheme}}}`,
    perScheme,
    swap ? `:root[data-theme=dark] ${swap}` : null,
    swap ? `@media (prefers-color-scheme:dark){:root:not([data-theme=light]) ${swap}}` : null,
  ]
    .filter((x): x is string => x !== null)
    .join('\n')
}
