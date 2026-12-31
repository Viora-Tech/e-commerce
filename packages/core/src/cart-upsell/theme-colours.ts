/** SOURCE OF TRUTH: the Cart drawer's theme colours — WHAT: a store theme's background, text, lines, button and savings colours, font and button corners as the drawer's `DrawerTheme`, from one of our themes or from an imported Liquid theme's `settings_data.json` / WHY: the drawer has no colours of its own (owner, 29 Nov 2026: every brand has its own); the admin preview and an imported theme's storefront both need them read on the server; browser safe */
import type { DrawerTheme } from '@commerce/blocks/cart-upsell'
import { fontStack } from '../theme/fonts'
import type { Theme } from '../theme/schema'
import { schemeFor } from '../theme/vars'

const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i

/** A `#rgb` or `#rrggbb` setting as `#rrggbb`; null for anything else (empty, rgba, a gradient). */
function hexOf(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const v = value.trim()
  if (!HEX.test(v)) return null
  if (v.length === 4) return `#${[...v.slice(1)].map((c) => c + c).join('')}`.toLowerCase()
  return v.toLowerCase()
}

const mix = (a: string, b: string, percent: number) => `color-mix(in srgb, ${a} ${percent}%, ${b})`

/** Our colour variables an imported theme must declare for the drawer to read them on the page. */
const PAGE_COLOUR_VARS = [/--color-bg\s*:/, /--color-ink\s*:/, /--color-brand\s*:/] as const

/**
 * True when an imported theme's layout or snippets declare our colour variables (Zero Drift's
 * `snippets/css-variables.liquid` does, and swaps them in dark mode). A theme with its own names
 * (Dawn's `--color-background`...) gets false, so the drawer keeps the colours read from its
 * settings rather than a page variable that does not exist or means something else.
 */
export function setsPageColourVars(sources: Iterable<string | null>): boolean {
  const found = new Set<number>()
  for (const text of sources) {
    if (!text) continue
    PAGE_COLOUR_VARS.forEach((re, i) => {
      if (re.test(text)) found.add(i)
    })
    if (found.size === PAGE_COLOUR_VARS.length) return true
  }
  return false
}

/** One of our themes: its light scheme, its button colour choice, body font and button radius. */
export function drawerThemeFromTheme(theme: Theme): DrawerTheme {
  const s = schemeFor(theme, 'light')
  const brand = theme.buttons.colour === 'brand'
  return {
    background: s.background,
    text: s.text,
    muted: s.textMuted,
    line: s.line,
    accent: brand ? s.button : s.text,
    accentText: brand ? s.buttonText : s.background,
    savings: theme.shared.success,
    font: fontStack(theme.fonts.body),
    buttonRadiusRem: Number((theme.shape.buttonRadius / 16).toFixed(4)),
  }
}

type SchemeGroup = {
  type?: unknown
  id?: unknown
  role?: Record<string, unknown>
  definition?: { id?: unknown; default?: unknown }[]
}

/** The theme's colour scheme group (Shopify's `color_scheme_group`), when it has one. */
function schemeGroup(schema: { settings?: unknown[] }[]): SchemeGroup | null {
  for (const g of schema) {
    for (const s of (g.settings ?? []) as SchemeGroup[]) {
      if (s?.type === 'color_scheme_group') return s
    }
  }
  return null
}

/** The first colour among `keys` in `values`. */
function pick(values: Record<string, unknown>, keys: readonly string[]): string | null {
  for (const k of keys) {
    const hex = hexOf(values[k])
    if (hex) return hex
  }
  return null
}

/** Shopify's role names, then the setting ids Dawn, Horizon and older themes use. */
const KEYS = {
  background: ['background', 'colors_background_1', 'color_background', 'background_color'],
  text: ['text', 'foreground', 'colors_text', 'color_text', 'color_foreground', 'text_color'],
  muted: ['text_muted', 'foreground_muted', 'muted', 'color_text_muted'],
  line: ['line', 'border', 'color_border', 'colors_border'],
  accent: [
    'primary_button_background',
    'button',
    'button_background',
    'colors_accent_1',
    'color_button',
    'accent_1',
  ],
  accentText: [
    'primary_button_text',
    'button_text',
    'button_label',
    'colors_solid_button_labels',
    'color_button_text',
  ],
  savings: ['colors_success', 'color_success', 'success'],
} as const

/**
 * An imported Liquid theme's colours: its first colour scheme (the scheme group's roles first,
 * so a theme naming its settings its own way still maps), else flat colour settings; anything
 * the theme does not set comes from `fallback` (the store's own theme settings).
 */
export function drawerThemeFromLiquid(
  settings: Record<string, unknown>,
  settingsSchema: { settings?: unknown[] }[],
  fallback: DrawerTheme,
): DrawerTheme {
  const group = schemeGroup(settingsSchema)
  const id = typeof group?.id === 'string' ? group.id : 'color_schemes'
  const schemes = settings[id] as Record<string, { settings?: Record<string, unknown> }> | undefined
  const first = schemes && typeof schemes === 'object' ? Object.values(schemes)[0] : undefined
  const defaults = Object.fromEntries(
    (group?.definition ?? []).flatMap((d) => (typeof d.id === 'string' ? [[d.id, d.default]] : [])),
  )
  const scheme: Record<string, unknown> = { ...defaults, ...(first?.settings ?? {}) }
  const role = group?.role ?? {}
  const roleOf = (r: string) => (typeof role[r] === 'string' ? [role[r] as string] : [])
  const from = (keys: readonly string[], roles: string[] = []) =>
    pick(scheme, [...roles.flatMap(roleOf), ...keys]) ?? pick(settings, keys)

  const background = from(KEYS.background, ['background']) ?? fallback.background
  const text = from(KEYS.text, ['text']) ?? fallback.text
  const accent = from(KEYS.accent, ['primary_button']) ?? text
  return {
    background,
    text,
    muted: from(KEYS.muted) ?? mix(text, background, 65),
    line: from(KEYS.line) ?? mix(text, background, 14),
    accent,
    accentText:
      from(KEYS.accentText, ['on_primary_button']) ?? (accent === text ? background : '#ffffff'),
    savings: pick(settings, KEYS.savings) ?? fallback.savings,
    // The page's own body font (an imported theme loads it itself).
    font: null,
    buttonRadiusRem: null,
  }
}
