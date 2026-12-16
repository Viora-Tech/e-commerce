/**
 * SOURCE OF TRUTH: the Blocks theme's look (shadcn Create-style tokens). WHAT a handful of
 * settings (base, accent and border colours, border width, corner radius, heading and body
 * fonts) and the CSS variables they become on the storefront root (`--background`,
 * `--foreground`, `--primary`, `--border`, `--radius`, `--font-heading` …). WHY every group and
 * block of the Blocks theme reads only these variables, so changing one setting restyles the
 * whole store. A theme with `blocks: null` (every other theme) gets none of them. Pure.
 */
import { z } from 'zod'
import { fontStack, THEME_FONT_IDS } from './fonts'

const HEX = /^#[0-9a-fA-F]{6}$/

export const BlocksTokensSchema = z.object({
  /** The page colour; text is black or white, whichever reads better on it. */
  base: z.string().regex(HEX),
  /** Buttons and highlights; their text is picked the same way. */
  accent: z.string().regex(HEX),
  /** Lines, outlines and input borders. */
  border: z.string().regex(HEX),
  /** Border width in px (0 to 4). */
  borderWidth: z.number().int().min(0).max(4),
  /** Corner radius in px (0 to 32). */
  radius: z.number().int().min(0).max(32),
  headingFont: z.enum(THEME_FONT_IDS),
  bodyFont: z.enum(THEME_FONT_IDS),
  /**
   * Colours from the theme's colour schemes instead of base, accent and border: every block
   * paints with the scheme of the section it sits in (`.color-<id>`), as the Waimers theme does.
   */
  useSchemes: z.boolean().default(false),
  /**
   * The "Wide" content width in px and its side space on a large window in px. Both were added
   * later without a default: a theme saved before them keeps the 90rem box.
   */
  wideWidth: z.number().int().min(960).max(1920).optional(),
  wideSides: z.number().int().min(16).max(96).optional(),
})
export type BlocksTokens = z.infer<typeof BlocksTokensSchema>

/** The Figma footer's look (Storefront · Sections, Footer 704:109532): ink page, white accent. */
export const DEFAULT_BLOCKS_TOKENS: BlocksTokens = {
  base: '#2B2A30',
  accent: '#FFFFFF',
  border: '#3E3D44',
  borderWidth: 1,
  radius: 8,
  headingFont: 'inter',
  bodyFont: 'figtree',
  useSchemes: false,
}

const rem = (px: number): string => `${Number((px / 16).toFixed(4))}rem`

function luminance(hex: string): number {
  const n = Number.parseInt(hex.slice(1), 16)
  const ch = (c: number) => {
    const s = c / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * ch((n >> 16) & 255) + 0.7152 * ch((n >> 8) & 255) + 0.0722 * ch(n & 255)
}

const INK = '#111111'
const PAPER = '#FFFFFF'

/** Black or white, whichever has more contrast on `hex`. */
export function readableOn(hex: string): string {
  const l = luminance(hex)
  return 1.05 / (l + 0.05) >= (l + 0.05) / (luminance(INK) + 0.05) ? PAPER : INK
}

/**
 * The Blocks colour variables read from a colour scheme's (`schemeVars` in `./vars.ts`). Declared
 * on the same element as the scheme (the root, a `.color-<id>` rule, a section's own box), so the
 * values follow the scheme there.
 */
export const SCHEME_BRIDGE_VARS: Readonly<Record<string, string>> = {
  '--background': 'var(--color-bg)',
  '--foreground': 'var(--color-ink)',
  '--muted-foreground': 'var(--color-muted)',
  '--muted': 'var(--color-surface)',
  '--primary': 'var(--color-brand)',
  '--primary-foreground': 'var(--color-on-brand)',
  '--border': 'var(--color-line)',
  '--input': 'var(--color-line)',
  '--ring': 'var(--color-accent)',
  // A solid button's own colours, where a scheme has them (`solidButton` in `./schema.ts`).
  '--button': 'var(--color-button,var(--color-brand))',
  '--button-foreground': 'var(--color-on-button,var(--color-on-brand))',
}

/** The "Wide" box's variables; none for a theme that does not set it. */
export function wideVars(tokens: BlocksTokens): Record<string, string> {
  const { wideWidth, wideSides } = tokens
  return {
    ...(wideWidth ? { '--bk-wide': rem(wideWidth) } : {}),
    // Grows with the window, from 1rem to the chosen space (3rem is reached at 100rem wide).
    ...(wideSides
      ? {
          '--bk-wide-sides': `clamp(1rem,${Number((wideSides / 16).toFixed(4))}vw,${rem(wideSides)})`,
        }
      : {}),
  }
}

/** The CSS custom properties the Blocks theme's groups and blocks read. */
export function blocksTokenVars(tokens: BlocksTokens): Record<string, string> {
  const shape = {
    '--border-width': rem(tokens.borderWidth),
    '--radius': rem(tokens.radius),
    '--font-heading': fontStack(tokens.headingFont),
    '--font-body': fontStack(tokens.bodyFont),
    ...wideVars(tokens),
  }
  if (tokens.useSchemes) return { ...SCHEME_BRIDGE_VARS, ...shape }
  const foreground = readableOn(tokens.base)
  return {
    '--background': tokens.base,
    '--foreground': foreground,
    '--muted-foreground': `color-mix(in oklab, ${foreground} 68%, ${tokens.base})`,
    '--muted': `color-mix(in oklab, ${foreground} 8%, ${tokens.base})`,
    '--primary': tokens.accent,
    '--primary-foreground': readableOn(tokens.accent),
    '--border': tokens.border,
    '--input': tokens.border,
    '--ring': tokens.accent,
    ...shape,
  }
}
