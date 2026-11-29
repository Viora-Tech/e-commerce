/** SOURCE OF TRUTH: the Cart drawer's own colours — WHAT: the merchant's "Use theme colours" switch and their button, button text, progress bar & savings and background colours (Settings page), and laying them over the theme's colours / WHY: some brands want the drawer to stand apart from the theme (owner, 29 Nov 2026); left on, or never saved, the drawer is exactly the theme's; browser safe */
import type { DrawerTheme } from '@commerce/blocks/cart-upsell'
import { z } from 'zod'

const Hex = z
  .string()
  .trim()
  .regex(/^#[0-9a-f]{6}$/i)
  .transform((v) => v.toLowerCase())

/** Each colour is null until the merchant picks one (then it is the theme's). */
export const DrawerColoursSchema = z.object({
  useTheme: z.boolean().default(true),
  button: Hex.nullable().default(null),
  buttonText: Hex.nullable().default(null),
  savings: Hex.nullable().default(null),
  background: Hex.nullable().default(null),
})
export type DrawerColours = z.infer<typeof DrawerColoursSchema>

/** The four colours the merchant can set, in the order the Settings page lists them. */
export const DRAWER_COLOUR_KEYS = ['button', 'buttonText', 'savings', 'background'] as const
export type DrawerColourKey = (typeof DRAWER_COLOUR_KEYS)[number]

/** Which theme colour each setting replaces. */
const TARGET: Record<DrawerColourKey, 'accent' | 'accentText' | 'savings' | 'background'> = {
  button: 'accent',
  buttonText: 'accentText',
  savings: 'savings',
  background: 'background',
}

/** The theme's value for each setting: what "From your theme" shows and Reset puts back. */
export function themeDrawerColours(theme: DrawerTheme): Record<DrawerColourKey, string> {
  return {
    button: theme.accent,
    buttonText: theme.accentText,
    savings: theme.savings,
    background: theme.background,
  }
}

/** True when the merchant's colours replace at least one of the theme's. */
export function drawerColoursActive(colours: DrawerColours | null | undefined): boolean {
  if (!colours || colours.useTheme) return false
  return DRAWER_COLOUR_KEYS.some((k) => colours[k] !== null)
}

/**
 * The theme with the merchant's colours on top: button, button text, savings and background
 * when "Use theme colours" is off. Text, lines, font and corners always stay the theme's. With
 * the switch on, or nothing saved, the theme comes back unchanged (the same object).
 */
export function withDrawerColours(
  theme: DrawerTheme,
  colours: DrawerColours | null | undefined,
): DrawerTheme {
  if (!colours || !drawerColoursActive(colours)) return theme
  const next = { ...theme }
  for (const k of DRAWER_COLOUR_KEYS) {
    const v = colours[k]
    if (v !== null) next[TARGET[k]] = v
  }
  return next
}
