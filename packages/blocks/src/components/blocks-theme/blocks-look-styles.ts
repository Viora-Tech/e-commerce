/**
 * The looks a Blocks group and heading can be given on top of their own settings: a card or panel
 * surface with a soft light of the accent in it, and big tight headings. Each reads only the theme
 * tokens, so they follow the colour scheme and Theme settings → Corners. Pure.
 *
 * A surface is the scheme's surface colour behind a hairline, with a soft shadow under it. The
 * shadow has one value for light and dark: its light top edge cannot be seen on white, and its
 * dark part cannot be seen on black.
 */
import { BK, HEADING_SIZE, type TypePreset } from './blocks-theme-styles'

const SURFACE_BASE =
  'border-[length:var(--border-width,0.0625rem)] border-solid border-(--border) bg-(--muted) text-(--foreground) shadow-[inset_0_0.0625rem_0_rgb(255_255_255/0.05),0_0.0625rem_0.125rem_rgb(10_10_10/0.04),0_0.75rem_2rem_-0.75rem_rgb(10_10_10/0.12)]'

/** Corners as a share of the theme's: a card's are 1.5 times a button's, a panel's twice. */
export const SURFACE_RADIUS = {
  card: 'calc(var(--radius) * 1.5)',
  panel: 'calc(var(--radius) * 2)',
  button: 'var(--radius)',
} as const
export type Surface = keyof typeof SURFACE_RADIUS

export const SURFACE: Record<Surface, string> = {
  card: `${SURFACE_BASE} rounded-[calc(var(--radius)*1.5)]`,
  panel: `${SURFACE_BASE} rounded-[calc(var(--radius)*2)]`,
  /** The button colours, for a group that looks like one inside something already linked. */
  button:
    'rounded-(--radius) bg-(--button,var(--primary)) text-(--foreground) [--foreground:var(--button-foreground,var(--primary-foreground))]',
}
export const surfaceOf = (value: unknown): Surface | undefined =>
  value === 'card' || value === 'panel' || value === 'button' ? value : undefined

/** A faint light of the accent colour, from one side of the group. */
export const GROUP_GLOW = {
  left: 'bg-[radial-gradient(70%_90%_at_22%_40%,color-mix(in_srgb,var(--primary)_15%,transparent),transparent_70%)]',
  right:
    'bg-[radial-gradient(60%_120%_at_100%_0%,color-mix(in_srgb,var(--primary)_15%,transparent),transparent_70%)]',
  top: 'bg-[radial-gradient(90%_70%_at_50%_18%,color-mix(in_srgb,var(--primary)_15%,transparent),transparent_70%)]',
} as const
export type GroupGlow = keyof typeof GROUP_GLOW
export const glowClass = (value: unknown): string =>
  typeof value === 'string' && value in GROUP_GLOW ? GROUP_GLOW[value as GroupGlow] : ''

/*
 * `!` on every one: an imported theme's page sizes its own h1 to h4 outside Tailwind's layers.
 */
const TIGHT = 'font-bold! tracking-[-0.03em]! normal-case! text-balance'
const SMALL = 'font-semibold! tracking-[-0.015em]! normal-case!'

/** Big, tight, as typed: Heading 1 and 2 grow with the window, 3 and 4 are for cards. */
const TIGHT_SIZE: Partial<Record<TypePreset, string>> = {
  h1: `${TIGHT} text-[clamp(2.25rem,1.5rem+3.2vw,4.5rem)]! leading-[1.08]!`,
  h2: `${TIGHT} text-[clamp(1.875rem,1.3rem+2.5vw,3.5rem)]! leading-[1.1]!`,
  h3: `${SMALL} text-lg! leading-[1.3]!`,
  h4: `${SMALL} text-base! leading-[1.35]!`,
}
const LARGER = `${TIGHT} text-[clamp(2.25rem,1.4rem+3.6vw,5rem)]! leading-[1.1]!`
const SMALLER = `${TIGHT} text-[clamp(1.75rem,1.3rem+2vw,3rem)]! leading-[1.2]!`

export type HeadingLook = 'tight' | 'tightLarge' | 'tightSmall' | 'cardName'
/** A name on a card: bold as Heading 3, lighter as the rest. */
const CARD_NAME = {
  bold: 'text-xl! leading-[1.2]! font-bold! tracking-[-0.02em]! normal-case!',
  light: 'text-xl! leading-[1.2]! font-semibold! tracking-[-0.015em]! normal-case!',
}

/** A heading's type: its preset, in the look chosen for it (none keeps the preset as it was). */
export function headingType(preset: TypePreset, look: unknown): string {
  const base = `${BK.heading} ${HEADING_SIZE[preset]}`
  if (look === 'cardName') return `${base} ${preset === 'h3' ? CARD_NAME.bold : CARD_NAME.light}`
  if (look === 'tightLarge') return `${base} ${LARGER}`
  if (look === 'tightSmall') return `${base} ${SMALLER}`
  if (look === 'tight' && TIGHT_SIZE[preset]) return `${base} ${TIGHT_SIZE[preset]}`
  return base
}
