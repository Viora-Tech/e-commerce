/**
 * The browser parts of the apps' blocks and embeds (delivery checker, EMI offers, loyalty...), as
 * `./parts.ts` is for our sections. In the storefront `@commerce/blocks/app-parts` is
 * `apps/storefront/src/lib/app-parts.ts`, where each is fetched only by a page that draws it.
 */
export * from './parts/delivery-checker'
export * from './parts/emi-offers'
export * from './parts/loyalty'
export * from './parts/notify-me'
export * from './parts/preorder-countdown'
export * from './parts/product-offers'
export * from './parts/quantity-breaks'
export * from './parts/reviews-tab'
