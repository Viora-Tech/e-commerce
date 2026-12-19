/** SOURCE OF TRUTH: the tier cards' style variables — WHAT: the theme's colours, the merchant's own on top, and the corner choice as `--qb-*` CSS variables / WHY: one look on our themes, on an imported theme and in the editor's preview; `!` in the classes because imported Liquid themes style label, select and p with their own rules */
import type { CSSProperties } from 'react'
import type { DrawerTheme } from '../cart-upsell/cart-upsell-types'
import type { BreakLook } from './break-types'

const PAGE_VARS = {
  '--qb-bg': 'var(--background, var(--color-bg, #ffffff))',
  '--qb-ink': 'var(--foreground, var(--color-ink, #16181d))',
  '--qb-muted': 'var(--muted-foreground, var(--color-muted, #6b6f78))',
  '--qb-line': 'var(--border, var(--color-line, #e7e8eb))',
  '--qb-accent': 'var(--primary, var(--color-brand, #16181d))',
  '--qb-accent-ink': 'var(--primary-foreground, var(--color-on-brand, #ffffff))',
  '--qb-save': 'var(--color-success, #1f7a3d)',
}

const themeVars = (t: DrawerTheme) => ({
  '--qb-bg': t.background,
  '--qb-ink': t.text,
  '--qb-muted': t.muted,
  '--qb-line': t.line,
  '--qb-accent': t.accent,
  '--qb-accent-ink': t.accentText,
  '--qb-save': t.savings,
})

const CORNERS: Record<BreakLook['corners'], string> = {
  theme: 'var(--radius-card, 0.75rem)',
  square: '0rem',
  small: '0.375rem',
  medium: '0.75rem',
  large: '1.25rem',
}

/** Black or white, whichever reads better on a hex colour (WCAG relative luminance). */
function inkOn(hex: string): string {
  const part = (i: number) => {
    const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }
  const light = 0.2126 * part(1) + 0.7152 * part(3) + 0.0722 * part(5)
  return light > 0.179 ? '#000000' : '#ffffff'
}

export function breakStyleVars(look: BreakLook, theme?: DrawerTheme | null): CSSProperties {
  return {
    ...(theme ? themeVars(theme) : PAGE_VARS),
    ...(look.accentColour
      ? { '--qb-accent': look.accentColour, '--qb-accent-ink': inkOn(look.accentColour) }
      : {}),
    ...(look.savingColour ? { '--qb-save': look.savingColour } : {}),
    ...(look.cardColour ? { '--qb-bg': look.cardColour, '--qb-ink': inkOn(look.cardColour) } : {}),
    ...(look.cardColour
      ? { '--qb-muted': `color-mix(in srgb, ${inkOn(look.cardColour)} 72%, ${look.cardColour})` }
      : {}),
    '--qb-radius': CORNERS[look.corners],
  } as unknown as CSSProperties
}

export const CARD = {
  box: 'group relative rounded-(--qb-radius) bg-(--qb-bg) text-(--qb-ink) transition-[box-shadow,background-color] duration-150 ease-out motion-reduce:transition-none',
  idle: 'shadow-[inset_0_0_0_0.0625rem_var(--qb-line)] hover:shadow-[inset_0_0_0_0.0625rem_var(--qb-muted)]',
  /** Its edge is a shadow, so picking a card never moves the words inside. */
  picked:
    'bg-[color-mix(in_srgb,var(--qb-accent)_8%,var(--qb-bg))] shadow-[inset_0_0_0_0.125rem_var(--qb-accent)]',
  off: 'opacity-55',
  row: 'relative m-0! flex min-h-11 w-full items-center gap-3 px-4! py-3.5! text-left! normal-case! tracking-normal!',
  radio:
    'grid size-5 shrink-0 place-items-center rounded-full border-[0.09375rem] border-solid border-(--qb-muted) group-data-picked:border-(--qb-accent) after:size-2.5 after:scale-0 after:rounded-full after:bg-(--qb-accent) after:transition-transform after:duration-150 group-data-picked:after:scale-100 motion-reduce:after:transition-none',
  count:
    'hidden size-11 shrink-0 place-items-center rounded-[0.5rem] bg-[color-mix(in_srgb,var(--qb-ink)_6%,var(--qb-bg))] text-[0.8125rem] font-bold tabular-nums min-[22rem]:grid',
  title: 'text-[0.9375rem] leading-snug font-semibold',
  pill: 'rounded-full bg-[color-mix(in_srgb,var(--qb-save)_14%,var(--qb-bg))] px-2 py-0.5 text-[0.75rem] leading-snug font-semibold whitespace-nowrap text-[color-mix(in_srgb,var(--qb-save)_80%,var(--qb-ink))]',
  sub: 'text-[0.8125rem] leading-snug text-(--qb-muted)',
  price: 'text-base leading-snug font-bold whitespace-nowrap tabular-nums',
  was: 'text-[0.8125rem] leading-snug whitespace-nowrap text-(--qb-muted) tabular-nums line-through',
  badge:
    'absolute -top-2.5 right-3 z-1 rounded-full bg-(--qb-accent) px-2.5 py-0.5 text-[0.6875rem] leading-normal font-semibold whitespace-nowrap text-(--qb-accent-ink)',
  select:
    'h-11! min-h-0! w-auto! min-w-0 max-w-full flex-1 cursor-pointer appearance-auto rounded-[0.5rem]! border! border-solid! border-(--qb-line)! bg-(--qb-bg)! px-2! py-0! text-[0.8125rem]! text-(--qb-ink)! shadow-none! focus-visible:outline-2! focus-visible:outline-(--qb-accent)! sm:h-8!',
}

/** On a quantity box: gone while the tier cards on the page say so (before any script runs). */
export const STEPPER_UNDER_BREAKS = '[body:has([data-hide-stepper])_&]:hidden!'
