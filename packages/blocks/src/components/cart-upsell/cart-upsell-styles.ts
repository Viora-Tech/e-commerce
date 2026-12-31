/** SOURCE OF TRUTH: the Cart drawer's style variables and shared class strings — WHAT: the store theme's colours, font and button corners plus the merchant's width and radius as `--cu-*` CSS variables, and the button, chip and text classes the drawer's parts repeat / WHY: one look for the storefront drawer and the editor preview, always in the theme's colours (owner, 29 Nov 2026: every brand has its own); `!` because imported Liquid themes style button, a and h2 with !important */
import type { CSSProperties } from 'react'
import type { DrawerLook, DrawerTheme } from './cart-upsell-types'

/** Our themes' CSS variables (`@commerce/core` theme vars), with neutral fallbacks. */
const PAGE_VARS = {
  '--cu-bg': 'var(--color-bg, #ffffff)',
  '--cu-ink': 'var(--color-ink, #16181d)',
  '--cu-muted': 'var(--color-muted, #6b6f78)',
  '--cu-line': 'var(--color-line, #e7e8eb)',
  '--cu-accent': 'var(--btn-bg, var(--color-brand, #16181d))',
  '--cu-accent-ink': 'var(--btn-text, var(--color-on-brand, #ffffff))',
  '--cu-save': 'var(--color-success, #1f7a3d)',
  '--cu-btn-radius': 'var(--radius-button, var(--cu-radius))',
}

/**
 * The button colour and its text for a theme read on the server: the page's own variables
 * first when it sets them (`pageVars`, they follow its dark mode), else the theme's colours.
 */
export function drawerAccent(t: DrawerTheme): { accent: string; accentText: string } {
  return t.pageVars
    ? {
        accent: `var(--btn-bg, var(--color-brand, ${t.accent}))`,
        accentText: `var(--btn-text, var(--color-on-brand, ${t.accentText}))`,
      }
    : { accent: t.accent, accentText: t.accentText }
}

/** A theme read on the server (an imported Liquid theme, the admin preview) as the same variables. */
function themeVars(t: DrawerTheme): Record<string, string> {
  const page = (name: string, fallback: string) =>
    t.pageVars ? `var(${name}, ${fallback})` : fallback
  const { accent, accentText } = drawerAccent(t)
  return {
    '--cu-bg': page('--color-bg', t.background),
    '--cu-ink': page('--color-ink', t.text),
    '--cu-muted': page('--color-muted', t.muted),
    '--cu-line': page('--color-line', t.line),
    '--cu-accent': accent,
    '--cu-accent-ink': accentText,
    '--cu-save': page('--color-success', t.savings),
    '--cu-btn-radius': t.buttonRadiusRem === null ? 'var(--cu-radius)' : `${t.buttonRadiusRem}rem`,
  }
}

/**
 * The drawer's CSS variables: the theme's colours (from `theme` when given, else our themes'
 * variables on the page) and the merchant's layout (width, radius, page dimming).
 */
export function drawerStyleVars(look: DrawerLook, theme?: DrawerTheme | null): CSSProperties {
  const dim = Math.max(0, Math.min(90, look.design.overlayOpacity))
  return {
    ...(theme ? themeVars(theme) : PAGE_VARS),
    ...(theme?.font ? { fontFamily: theme.font } : {}),
    // Upsell cards and the announcement: a light tint of the text on the background, so it
    // shows on every theme (some set their "surface" to the page colour).
    '--cu-surface': 'color-mix(in srgb, var(--cu-ink) 5%, var(--cu-bg))',
    '--cu-bar': 'var(--cu-ink)',
    '--cu-overlay': `rgb(0 0 0 / ${dim}%)`,
    '--cu-width': `${look.settings.widthRem}rem`,
    '--cu-radius': `${look.settings.radiusRem}rem`,
  } as unknown as CSSProperties
}

/** Checkout and Add: the merchant's accent with its text colour. */
export const PRIMARY_BUTTON =
  'inline-flex w-full min-h-11 cursor-pointer items-center justify-center gap-2 rounded-(--cu-btn-radius)! border-0! bg-(--cu-accent)! px-5! text-[0.9375rem]! font-semibold! normal-case! tracking-normal! text-(--cu-accent-ink)! no-underline! shadow-none! transition-[opacity] duration-150 hover:opacity-90 disabled:cursor-default disabled:opacity-60'

/** The small Add button on an upsell card. */
export const SMALL_BUTTON =
  'inline-flex h-8 shrink-0 cursor-pointer items-center justify-center rounded-(--cu-btn-radius)! border-0! bg-(--cu-accent)! px-3.5! text-[0.8125rem]! font-semibold! normal-case! tracking-normal! text-(--cu-accent-ink)! shadow-none! transition-[opacity] duration-150 hover:opacity-90 disabled:opacity-60'

/** A round icon button (close, arrows, stepper). */
export const ICON_BUTTON =
  'inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full! border-0! bg-transparent! p-0! text-(--cu-ink)! shadow-none! hover:bg-(--cu-line)! disabled:cursor-default disabled:opacity-40'

export const MUTED_TEXT = 'text-[0.8125rem] leading-snug text-(--cu-muted)'
/** Why an add was refused, by the button pressed. */
export const ERROR_TEXT =
  'm-0! text-[0.75rem]! font-medium! leading-snug! text-[color-mix(in_oklab,#dc2626_85%,var(--cu-ink))]!'
export const SAVE_TEXT = 'text-[0.8125rem] font-medium text-(--cu-save)'

/** A chip for an applied code or a line's discount. */
export const CHIP =
  'inline-flex items-center gap-1 rounded-full bg-(--cu-line) px-2.5 py-0.5 text-[0.75rem] font-medium text-(--cu-ink)'

/** Longest custom CSS kept after cleaning. */
const MAX_CUSTOM_CSS = 10_000

/** The merchant's custom CSS for the drawer: every rule nested under `.cu-drawer`. */
export const scopedDrawerCss = (css: string): string => scopedCss('.cu-drawer', css)

/**
 * The merchant's custom CSS, safe to put in a `<style>`: no way out of the style element (`<`),
 * no imports, no `url()` (no tracking pixels or data leaks), no old IE expressions, and every
 * rule nested under `scope` so it reaches only that part (the drawer, the sticky button).
 */
export function scopedCss(scope: string, css: string): string {
  const clean = css
    .slice(0, MAX_CUSTOM_CSS)
    .replace(/<[\s\S]*$/, '')
    .replace(/@import[^;]*;?/gi, '')
    .replace(/url\s*\([^)]*\)/gi, 'none')
    .replace(/expression\s*\(/gi, '(')
    .replace(/@charset[^;]*;?/gi, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
  // A `}` that would close the drawer's block cuts the rest off; open blocks are closed.
  let depth = 0
  let end = clean.length
  for (let i = 0; i < clean.length; i++) {
    if (clean[i] === '{') depth++
    else if (clean[i] === '}' && --depth < 0) {
      end = i
      depth = 0
      break
    }
  }
  const body = `${clean.slice(0, end)}${'}'.repeat(depth)}`.trim()
  return body ? `${scope}{${body}}` : ''
}
