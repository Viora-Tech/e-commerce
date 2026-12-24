import { FLOATING_TAB } from '@commerce/plugin-reviews/blocks'

/**
 * The app embeds a plain HTML page draws itself (no React): an embed listed here that is on does
 * not hand the page to React (`app-embed`); `render.ts` writes it instead. The Rust storefront
 * reads the same list (`plain` in its `generated/app-embeds.json`, `gen_static.ts`).
 *
 * - `reviews/FloatingTab`: the tab and its panel (`reviews-tab.ts`).
 */
export const PLAIN_EMBEDS: ReadonlySet<string> = new Set([FLOATING_TAB])
