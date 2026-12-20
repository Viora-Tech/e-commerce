/**
 * The parts of our sections that run in the browser, as the sections (server components) use them.
 *
 * One file in `./parts/` is one download. In the storefront, `@commerce/blocks/parts` is
 * `apps/storefront/src/lib/section-parts.ts` instead (`turbopack.resolveAlias` in its
 * next.config.ts): the same names, each fetched only by a page that draws it. Everywhere else (the
 * theme editor, tests, scripts) they are the plain components below.
 *
 * So a section imports such a part from `@commerce/blocks/parts`, never from its own file: one
 * direct import puts it back in every page's download. A new part is added in three places: its
 * family in `./parts/`, the storefront's file, and the section's import
 * (`apps/storefront/src/lib/section-parts.test.ts` checks all three).
 *
 * Keep a family as large as one area of a page (the product page, the cart). Smaller files were
 * measured and made pages heavier: the code two files share is copied into both.
 *
 * The parts the apps' own blocks use are in `./app-parts.ts`, the same way: an app's manifest is also
 * read where no section is ever drawn, and should not load them all.
 */
export * from './parts/add-ons'
export * from './parts/announcement'
export * from './parts/blocks-forms'
export * from './parts/blocks-header'
export * from './parts/browse'
export * from './parts/cart-page'
export * from './parts/faq'
export * from './parts/featured-carousel'
export * from './parts/featured-product'
export * from './parts/floating-buttons'
export * from './parts/hero-carousel'
export * from './parts/image-comparison'
export * from './parts/kit-carousel'
export * from './parts/kit-later'
export * from './parts/kit-photos'
export * from './parts/kit-product'
export * from './parts/kit-reviews'
export * from './parts/kit-small'
export * from './parts/kit-tabs'
export * from './parts/kit-unbox'
export * from './parts/library'
export * from './parts/newsletter'
export * from './parts/predictive-search'
export * from './parts/product-card'
export * from './parts/product-page'
export * from './parts/product-sections'
export * from './parts/product-view'
export * from './parts/review-sections'
export * from './parts/reviews'
export * from './parts/reviews-showcase'
export * from './parts/signup-popup'
export * from './parts/size-guide'
export * from './parts/social-wall'
export * from './parts/store-header'
export * from './parts/tabbed-products'
export * from './parts/zero-drift-small'
