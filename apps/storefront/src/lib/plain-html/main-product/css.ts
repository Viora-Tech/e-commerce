import { MAIN_PRODUCT_STYLES } from './styles.generated'

/**
 * The box's styles: the blocks stylesheets the React page has in its global CSS (only the files
 * the box's classes are in, `styles.generated.ts`), then two rules of its own: the variant parts'
 * boxes take no room (and the theme's `title + price` rule reaches the price inside its box), and
 * the stepper hides under Quantity breaks cards, as on the React page.
 * In the head before the theme's stylesheets, so the theme wins a tie as it does on React's page.
 */
export const MAIN_PRODUCT_CSS = `${MAIN_PRODUCT_STYLES}.wc-part{display:contents}.product-layout__info>:is(.product-info__rating,.product-info__title)+.wc-part>.product-info__price{margin-top:-0.5rem}body:has([data-hide-stepper]) .wc-stepper{display:none!important}`
