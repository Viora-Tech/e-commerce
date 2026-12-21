/**
 * SOURCE OF TRUTH KEYWORDS: sized copies of section pictures, cover sizes, video poster copy
 * WHAT:  What a section needs to draw one of the copies Files keeps of a picture (320, 640, 1280,
 *        1920 and its own width) where it used to draw the original.
 * WHY:   A panel 165 px wide in the Waimers draft was drawn from a 6.9 MB PNG (21 Dec 2026).
 */
import type { MediaImage } from './types'

export type SizedImage = {
  url?: string | undefined
  alt?: string | null | undefined
  /** Added by the storefront for a picture in Files (`lib/section-images.ts`). */
  variants?: MediaImage['variants']
}

/**
 * `sizes` of a picture that covers a section behind its words. The section can be far taller than
 * wide (a phone's hero), where a landscape picture is drawn wider than the window: its height
 * decides, up to a 16:9 picture on a section three quarters of the window tall.
 */
export const BACKDROP_SIZES = 'max(100vw, 134vh)'

/**
 * The WebP copy at least `width` wide, for the places that take one address and no `srcset` (a
 * video's `poster`, a cart line's small picture); the widest copy when none is, the picture itself without copies.
 */
export function sizedCopy(image: SizedImage | null | undefined, width: number): string {
  const url = image?.url ?? ''
  const widths = Object.keys(image?.variants ?? {})
    .map(Number)
    .filter((w) => Number.isFinite(w))
    .sort((a, b) => a - b)
  const wanted = widths.find((w) => w >= width) ?? widths.at(-1)
  return (wanted && image?.variants?.[String(wanted)]?.webp) || url
}
