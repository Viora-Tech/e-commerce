import { contrastRatio } from '../theme/contrast'
import { fontStack } from '../theme/fonts'
import type { CheckoutBranding, CheckoutCorners } from './branding'

const INK_DARK = '#111111'
const INK_LIGHT = '#FFFFFF'

/** White or near-black, whichever has more contrast on `background`. */
function readableInk(background: string): string {
  return contrastRatio(background, INK_LIGHT) >= contrastRatio(background, INK_DARK)
    ? INK_LIGHT
    : INK_DARK
}

/** Field and card radius, then button radius, per corner style. */
const RADII: Record<CheckoutCorners, [string, string]> = {
  sharp: ['0.25rem', '0.25rem'],
  soft: ['0.625rem', '0.75rem'],
  round: ['0.875rem', '62.5rem'],
}

/** A url() value that cannot break out of the declaration; the url is already schema-checked. */
const cssUrl = (url: string): string => `url("${url.replace(/["\\\n\r]/g, '')}")`

/**
 * The checkout's custom properties. The shell sets them on its root element; the
 * storefront's globals.css maps them to Tailwind tokens (`bg-ck-button`, `rounded-ck`)
 * and darkens the summary in dark mode. The admin preview sets the same ones.
 */
export function checkoutBrandingVars(branding: CheckoutBranding): Record<string, string> {
  const { summary } = branding
  const [radius, buttonRadius] = RADII[branding.corners]
  const image = summary.kind === 'image' && summary.image ? summary.image.url : null
  return {
    '--ck-accent': branding.accent,
    '--ck-accent-ink': readableInk(branding.accent),
    '--ck-button': branding.button,
    '--ck-button-ink': readableInk(branding.button),
    '--ck-radius': radius,
    '--ck-radius-button': buttonRadius,
    '--ck-font': fontStack(branding.font),
    '--ck-summary-light': summary.colour,
    '--ck-summary-ink-light': readableInk(summary.colour),
    '--ck-summary-image': image ? cssUrl(image) : 'none',
  }
}
