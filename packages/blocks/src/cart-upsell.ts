/** SOURCE OF TRUTH: `@commerce/blocks/cart-upsell` — WHAT: the Cart drawer & upsells app's drawer (frame, panel and parts) and its view types / WHY: the storefront drawer and the admin editor's live preview render the same component; one subpath so the main barrel does not grow */

export { default as CartDrawerFrame } from './components/cart-upsell/cart-drawer-frame'
export { default as CartDrawerSide } from './components/cart-upsell/cart-drawer-side'
export { default as CartDrawerView } from './components/cart-upsell/cart-drawer-view'
export {
  default as CartStickyButton,
  type StickyCartLook,
} from './components/cart-upsell/cart-sticky-button'
export * from './components/cart-upsell/cart-upsell-styles'
export type * from './components/cart-upsell/cart-upsell-types'
export { pickShownUpsells } from './components/cart-upsell/drawer-rules'
export type * from './components/cart-upsell/offer-types'
export { default as PostPurchaseOffer } from './components/cart-upsell/post-purchase-offer'
export {
  default as ProductOffers,
  type ProductOfferAdd,
} from './components/cart-upsell/product-offers'
export { cartUpsellDrawerContent } from './data/cart-upsell-drawer'
