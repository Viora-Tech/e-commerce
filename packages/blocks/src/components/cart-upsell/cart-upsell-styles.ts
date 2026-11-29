/** SOURCE OF TRUTH: the Cart drawer's style variables and shared class strings — WHAT: the merchant's colours, width and radius as `--cu-*` CSS variables, and the button, chip and text classes the drawer's parts repeat / WHY: one look for the storefront drawer and the editor preview; `!` because imported Liquid themes style button, a and h2 with !important */
import type { CSSProperties } from 'react'
import type { DrawerLook } from './cart-upsell-types'

/** A hex colour at an opacity (0 to 100) as `#rrggbbaa`. */
function withAlpha(hex: string, percent: number): string {
  const a = Math.round((Math.max(0, Math.min(100, percent)) / 100) * 255)
  return `${hex}${a.toString(16).padStart(2, '0')}`
}

/** The look as CSS variables on the drawer's root. */
export function drawerStyleVars(look: DrawerLook): CSSProperties {
  const d = look.design
  return {
    '--cu-bg': d.background,
    '--cu-ink': d.text,
    '--cu-muted': d.muted,
    '--cu-line': d.line,
    '--cu-accent': d.accent,
    '--cu-accent-ink': d.accentText,
    '--cu-save': d.savings,
    '--cu-bar': d.bar,
    '--cu-overlay': withAlpha(d.overlay, d.overlayOpacity),
    '--cu-width': `${look.settings.widthRem}rem`,
    '--cu-radius': `${look.settings.radiusRem}rem`,
  } as CSSProperties
}

/** Checkout and Add: the merchant's accent with its text colour. */
export const PRIMARY_BUTTON =
  'inline-flex w-full min-h-12 cursor-pointer items-center justify-center gap-2 rounded-(--cu-radius)! border-0! bg-(--cu-accent)! px-5! text-[0.9375rem]! font-semibold! normal-case! tracking-normal! text-(--cu-accent-ink)! no-underline! shadow-none! transition-[opacity] duration-150 hover:opacity-90 disabled:cursor-default disabled:opacity-60'

/** The small Add button on an upsell card. */
export const SMALL_BUTTON =
  'inline-flex h-8 shrink-0 cursor-pointer items-center justify-center rounded-(--cu-radius)! border-0! bg-(--cu-accent)! px-3.5! text-[0.8125rem]! font-semibold! normal-case! tracking-normal! text-(--cu-accent-ink)! shadow-none! transition-[opacity] duration-150 hover:opacity-90 disabled:opacity-60'

/** A text button (the code link, remove). */
export const TEXT_BUTTON =
  'inline-flex cursor-pointer items-center gap-1 border-0! bg-transparent! p-0! text-[0.8125rem]! font-medium! normal-case! tracking-normal! text-(--cu-ink)! underline! underline-offset-4 shadow-none!'

/** A round icon button (close, arrows, stepper). */
export const ICON_BUTTON =
  'inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full! border-0! bg-transparent! p-0! text-(--cu-ink)! shadow-none! hover:bg-(--cu-line)! disabled:cursor-default disabled:opacity-40'

export const MUTED_TEXT = 'text-[0.8125rem] leading-snug text-(--cu-muted)'
export const SAVE_TEXT = 'text-[0.8125rem] font-medium text-(--cu-save)'

/** A chip for an applied code or a line's discount. */
export const CHIP =
  'inline-flex items-center gap-1 rounded-full bg-(--cu-line) px-2.5 py-0.5 text-[0.75rem] font-medium text-(--cu-ink)'
