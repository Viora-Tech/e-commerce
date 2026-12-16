/**
 * SOURCE OF TRUTH: the Waimers look on the Blocks theme's groups and blocks. WHAT the Blocks
 * tokens for Waimers (Plus Jakarta Sans, 0.75rem corners, colours from the colour schemes), its
 * five schemes and the theme settings around them (`waimersLook`: dark until the shopper picks
 * light). WHY the native Waimers sections are the shared Blocks pieces with Waimers tokens, not
 * their own components: one setting restyles all of them. The values are those of the theme live
 * on www.waimers.in ("Zero Drift", `snippets/revamp-styles.liquid`). Pure.
 *
 * A card's corners are 1.5 times the theme's and a panel's twice, so `radius` 12 gives live's
 * 0.75rem buttons, 1.125rem cards and 1.5rem panels.
 */
import type { BlocksTokens } from './blocks-tokens'
import { type ColorScheme, defaultTheme, type Theme } from './schema'

/** Waimers' Blocks tokens: colours from the section's scheme, live's 100rem page. */
export const WAIMERS_BLOCKS_TOKENS: BlocksTokens = {
  base: '#0A0A0A',
  accent: '#6C3BAA',
  border: '#262626',
  borderWidth: 1,
  radius: 12,
  headingFont: 'plus-jakarta-sans',
  bodyFont: 'plus-jakarta-sans',
  useSchemes: true,
  wideWidth: 1600,
  wideSides: 48,
}

/** The purple button every scheme but Purple wears; links and icons are lighter on dark. */
const PURPLE_BUTTON = { solidButton: '#6C3BAA', solidButtonText: '#FFFFFF' }
const LIGHT = {
  text: '#0A0A0A',
  textMuted: '#5F5F68',
  surface: '#FFFFFF',
  button: '#6C3BAA',
  buttonText: '#FFFFFF',
  accent: '#00FCED',
  ...PURPLE_BUTTON,
}
const DARK = {
  text: '#FAFAFA',
  textMuted: '#A1A1A1',
  button: '#9B6FE0',
  buttonText: '#0A0A0A',
  accent: '#00FCED',
  ...PURPLE_BUTTON,
}

/** The five Zero Drift schemes. A light page wears Mist and a dark one Night. */
const SCHEMES: ColorScheme[] = [
  { id: 'scheme-1', name: 'White', background: '#FFFFFF', line: '#EBEBEB', ...LIGHT },
  {
    id: 'scheme-2',
    name: 'Night',
    background: '#0A0A0A',
    surface: '#171717',
    line: '#262626',
    ...DARK,
  },
  {
    id: 'scheme-3',
    name: 'Charcoal',
    background: '#171717',
    surface: '#1F1F1F',
    line: '#2B2B2B',
    ...DARK,
  },
  {
    id: 'scheme-4',
    name: 'Purple',
    background: '#6C3BAA',
    text: '#FFFFFF',
    textMuted: '#E6DCF5',
    line: '#8A63C2',
    surface: '#7A4BBE',
    button: '#FFFFFF',
    buttonText: '#6C3BAA',
    accent: '#00FCED',
    solidButton: '#FFFFFF',
    solidButtonText: '#6C3BAA',
  },
  { id: 'scheme-5', name: 'Mist', background: '#F4F4F6', line: '#E1E1E4', ...LIGHT },
]

/** The same schemes as `{ id, name }`, for a list to pick from. */
export const WAIMERS_SCHEMES: readonly { id: string; name: string }[] = SCHEMES.map(
  ({ id, name }) => ({ id, name }),
)

/**
 * A theme's settings with the Waimers look: tokens, schemes, fonts, corners and buttons, dark for
 * everyone until they pick light. Everything else (logo, social links, cart, apps) is kept.
 */
export function waimersLook(settings: Theme = defaultTheme): Theme {
  return {
    ...settings,
    schemes: SCHEMES.map((s) => ({ ...s })),
    lightScheme: 'scheme-5',
    darkScheme: 'scheme-2',
    darkMode: { ...settings.darkMode, enabled: true, default: 'dark' },
    fonts: {
      ...settings.fonts,
      heading: 'plus-jakarta-sans',
      body: 'plus-jakarta-sans',
      headingTracking: -0.03,
    },
    shape: { ...settings.shape, buttonRadius: 12, cardRadius: 18, inputRadius: 10 },
    layout: { ...settings.layout, pageWidth: 1600 },
    buttons: { ...settings.buttons, style: 'solid', colour: 'brand', uppercase: false },
    blocks: { ...WAIMERS_BLOCKS_TOKENS },
  }
}
