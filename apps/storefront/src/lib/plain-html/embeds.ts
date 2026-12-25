import { FLOATING_TAB } from '@commerce/plugin-reviews/blocks'

/**
 * The app embeds a plain HTML page draws itself (no React): an embed listed here that is on does
 * not hand the page to React (`app-embed`); `render.ts` writes it instead. The Rust storefront
 * reads the same list (`plain` in its `generated/app-embeds.json`, `gen_static.ts`).
 *
 * - `reviews/FloatingTab`: the tab and its panel (`reviews-tab.ts`).
 */
export const PLAIN_EMBEDS: ReadonlySet<string> = new Set([FLOATING_TAB])

/**
 * Embeds that draw nothing on a collection page: the Quantity breaks app's tier cards are drawn
 * by the product page (its embed lists listings only so pages with product cards count as its).
 */
export const LISTING_SILENT_EMBEDS: ReadonlySet<string> = new Set(['quantity-breaks/Offer'])
