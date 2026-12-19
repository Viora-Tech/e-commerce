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
  banner: 'calc(var(--radius) * 2)',
  row: 'var(--radius)',
} as const
export type Surface = keyof typeof SURFACE_RADIUS

export const SURFACE: Record<Surface, string> = {
  card: `${SURFACE_BASE} rounded-[calc(var(--radius)*1.5)]`,
  panel: `${SURFACE_BASE} rounded-[calc(var(--radius)*2)]`,
  /** The button colours, for a group that looks like one inside something already linked. */
  button:
    'rounded-(--radius) bg-(--button,var(--primary)) text-(--foreground) [--foreground:var(--button-foreground,var(--primary-foreground))]',
  /** A page's opening panel: light from two corners, its inside space growing with the window. */
  banner: `${SURFACE_BASE} w-full overflow-hidden rounded-[calc(var(--radius)*2)] bg-[radial-gradient(55%_140%_at_92%_0%,color-mix(in_srgb,var(--primary)_15%,transparent),transparent_70%),radial-gradient(40%_90%_at_0%_100%,color-mix(in_srgb,var(--primary)_15%,transparent),transparent_70%)] p-[clamp(1.25rem,3vw,3rem)]`,
  /** A line inside a card, on the page's own colour. */
  row: 'rounded-(--radius) border-[length:var(--border-width,0.0625rem)] border-solid border-(--border) bg-(--background) text-(--foreground)',
}
export const surfaceOf = (value: unknown): Surface | undefined =>
  typeof value === 'string' && Object.hasOwn(SURFACE, value) ? (value as Surface) : undefined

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
const WIDER = `${TIGHT} text-[clamp(2rem,1.3rem+2.8vw,4rem)]! leading-[1.05]!`
/** Over a picture as tall as the window. */
const STAGE = `${TIGHT} text-[clamp(2.5rem,1.4rem+4.2vw,5.75rem)]! leading-[1.02]! tracking-[-0.04em]!`

export type HeadingLook =
  | 'tight'
  | 'tightLarge'
  | 'tightSmall'
  | 'tightWide'
  | 'tightStage'
  | 'cardName'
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
  if (look === 'tightWide') return `${base} ${WIDER}`
  if (look === 'tightStage') return `${base} ${STAGE}`
  if (look === 'tight' && TIGHT_SIZE[preset]) return `${base} ${TIGHT_SIZE[preset]}`
  return base
}
