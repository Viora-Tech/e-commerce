/**
 * SOURCE OF TRUTH KEYWORDS: plain product page, server-only helpers, no React
 * WHAT:  The pure pieces of the product buy box (`ProductView`) the storefront's plain HTML
 *        product page reuses (`apps/storefront/src/lib/plain-html/main-product`): settings,
 *        copy, spec cells and rows, gallery order, variant picker rules, icons.
 * WHY:   That page is written as a string with no React; these are imported from modules
 *        without `'use client'`, so a server module can call them.
 * WHERE: `apps/storefront/src/lib/plain-html/main-product/*`.
 */
export { ICON_NAMES, iconSvg, isIconName } from './components/icon'
export {
  swatchFile,
  swatchImages,
  valueUnavailable,
} from './components/product-variant-picker'
export { breadcrumbsContent } from './data/breadcrumbs'
export { priceContent } from './data/price'
export { quantityContent } from './data/quantity'
export { mainProductContent } from './data/zero-drift/main-product'
export { variantOnPreorder } from './preorder-state'
export { galleryForVariant, slideForVariant, variantImageUrls } from './product-gallery-order'
export { specCells, specRows, specTable } from './product-specs'
export { withImportedDefaults } from './sections/imported-defaults'
export {
  hasCopy,
  type MainProductSettings,
  mainProductSettings,
  whatsappHref,
} from './sections/main-product-settings'
export { safeHref } from './slot-types'
