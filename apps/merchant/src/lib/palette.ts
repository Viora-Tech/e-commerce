import { deriveAccentPalette, hexToOklch, KIT_PALETTE } from '@commerce/core/admin-accent'

/** The two looks the app paints in. */
export type Scheme = 'light' | 'dark'

/**
 * Every colour of the app for one look. The accent comes from the admin's own derivation
 * (Settings › Appearance, packages/core/src/admin-accent), never from a fixed brand colour here.
 * Each key is also a Tailwind colour (`bg-surface`, `text-on-accent`; see tailwind.config.js).
 */
export type Palette = ReturnType<typeof buildPalette>

/* Figma "Mobile app · Merchant", V2 set; the accent parts are added by buildPalette. */
const LIGHT = {
  canvas: '#f2f2ef',
  surface: '#ffffff',
  ink: '#111111',
  muted: '#6b6b6b',
  faint: '#a3a3a3',
  tray: 'rgba(0,0,0,0.05)',
  line: 'rgba(0,0,0,0.06)',
  chip: 'rgba(0,0,0,0.05)',
  strong: '#111111',
  'on-strong': '#ffffff',
  tile: '#111111',
  'on-tile': '#ffffff',
  night: '#111111',
  'on-night': '#ffffff',
  'night-muted': '#a3a3a3',
  'night-line': 'rgba(255,255,255,0.12)',
  bar: 'rgba(17,17,17,0.94)',
  'bar-icon': '#d4d4d4',
  'bar-pill': '#ffffff',
  'on-bar-pill': '#111111',
  photo: '#ffffff',
  skeleton: '#e9e9e5',
  shine: '#ffffff',
  ok: '#166534',
  bad: '#b91c1c',
  'ok-soft': '#e3f4e6',
  'ok-ink': '#166534',
  'warn-soft': '#fdf0d5',
  'warn-ink': '#92400e',
  'bad-soft': '#fde4e1',
  'bad-ink': '#991b1b',
  'info-soft': '#e2ecfb',
  'info-ink': '#1e40af',
  'idle-soft': '#ebebe8',
  'idle-ink': '#525252',
  'switch-off': '#a3a3a3',
  shadow: 'rgba(18,18,13,0.10)',
  'shadow-near': 'rgba(18,18,13,0.05)',
  rim: 'rgba(255,255,255,0)',
  scrim: 'rgba(0,0,0,0.45)',
}

/* Dark: the admin's `.dark` values (packages/ui/src/styles.css). Black cards become raised grey
   with a thin edge, since black on a black page would vanish. */
const DARK: typeof LIGHT = {
  canvas: '#0a0a0a',
  surface: '#171717',
  ink: '#fafafa',
  muted: '#a1a1a1',
  faint: '#737373',
  tray: 'rgba(255,255,255,0.05)',
  line: 'rgba(255,255,255,0.08)',
  chip: 'rgba(255,255,255,0.08)',
  strong: '#fafafa',
  'on-strong': '#171717',
  tile: '#262626',
  'on-tile': '#fafafa',
  night: '#262626',
  'on-night': '#fafafa',
  'night-muted': '#b3b3b3',
  'night-line': 'rgba(255,255,255,0.12)',
  bar: 'rgba(38,38,38,0.96)',
  'bar-icon': '#d4d4d4',
  'bar-pill': '#fafafa',
  'on-bar-pill': '#171717',
  // Product photos have white edges, so they keep a white ground.
  photo: '#ffffff',
  skeleton: '#262626',
  shine: '#525252',
  ok: '#4ade80',
  bad: '#f87171',
  'ok-soft': 'rgba(34,197,94,0.12)',
  'ok-ink': '#4ade80',
  'warn-soft': 'rgba(245,158,11,0.12)',
  'warn-ink': '#fbbf24',
  'bad-soft': 'rgba(239,68,68,0.12)',
  'bad-ink': '#f87171',
  'info-soft': 'rgba(59,130,246,0.14)',
  'info-ink': '#60a5fa',
  'idle-soft': 'rgba(255,255,255,0.08)',
  'idle-ink': '#b3b3b3',
  'switch-off': '#525252',
  shadow: 'rgba(0,0,0,0.70)',
  'shadow-near': 'rgba(0,0,0,0.40)',
  rim: 'rgba(255,255,255,0.08)',
  scrim: 'rgba(0,0,0,0.65)',
}

const BASE = { light: LIGHT, dark: DARK }

/** Above this OKLCH lightness a colour is too pale for a thin line on white (under about 3:1). */
const PALE = 0.65

/** `rgb(95 191 135 / 0.12)` as the admin writes it -> `rgba(95,191,135,0.12)`, which React Native reads. */
export function nativeColor(css: string): string {
  const m = /^rgb\(\s*(\d+)\s+(\d+)\s+(\d+)\s*\/\s*([\d.]+)\s*\)$/.exec(css)
  return m ? `rgba(${m[1]},${m[2]},${m[3]},${m[4]})` : css
}

/** `#rrggbb` at an opacity. */
function fade(hex: string, alpha: number): string {
  const n = Number.parseInt(hex.slice(1), 16)
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`
}

/**
 * The app's colours for a look and the member's accent (`appearance.get` › `effective`; null is
 * the neutral default). The accent pair is picked by what it sits on: `accent` on the page and on
 * cards, `night-accent` on black cards and the tab bar, `strong-accent` on the dark filter pill
 * (which turns light in dark mode). Text on a pair is always its own `on-…` colour.
 */
export function buildPalette(accent: string | null, scheme: Scheme) {
  const set = accent ? deriveAccentPalette(accent) : KIT_PALETTE
  const own = set[scheme]
  const other = scheme === 'light' ? set.dark : set.light
  const pale = scheme === 'light' && hexToOklch(own.primary).l > PALE
  return {
    ...BASE[scheme],
    accent: own.primary,
    'on-accent': own.primaryForeground,
    'accent-soft': nativeColor(own.primarySoft),
    'accent-tint': nativeColor(own.primaryTint),
    'night-accent': set.dark.primary,
    'on-night-accent': set.dark.primaryForeground,
    'strong-accent': other.primary,
    'on-strong-accent': other.primaryForeground,
    /** Thin lines and small marks on a card: the accent, or ink when it is too pale to see. */
    graph: pale ? BASE[scheme].ink : own.primary,
    /** The short glow behind a new order arriving at the top of the list. */
    fresh: fade(own.primary, 0.14),
  }
}

/** The palette as CSS variables for NativeWind (`--c-surface`), set once on the app's root view. */
export function paletteVars(palette: Palette): Record<string, string> {
  return Object.fromEntries(Object.entries(palette).map(([key, value]) => [`--c-${key}`, value]))
}
