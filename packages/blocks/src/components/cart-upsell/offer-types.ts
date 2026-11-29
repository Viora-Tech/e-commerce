/** SOURCE OF TRUTH: Cart drawer & upsells offer view types — WHAT: what the product page offers (frequently bought together, quantity breaks) and the order page's post-purchase offer draw, every price worked out on the server / WHY: the storefront widgets and the admin preview render the same components from these shapes; `@commerce/core/cart-upsell` builds them */
import type { DrawerVariant } from './cart-upsell-types'

export type BundleItem = {
  productId: string
  handle: string
  title: string
  imageUrl: string | null
  variantId: string
  variantTitle: string | null
  unitPricePaise: number
  /** The product whose page this is. */
  main: boolean
}

export type ProductBundleData = {
  id: string
  title: string
  items: BundleItem[]
  /** Every item once at full price. */
  totalPaise: number
  /** Every item once with the bundle discount (only with all of them in the cart). */
  bundlePaise: number
  savingPaise: number
}

export type BreakTierPrice = {
  index: number
  quantity: number
  label: string
  popular: boolean
  percent: number
  fullPaise: number
  pricePaise: number
}

export type QuantityBreakData = {
  id: string
  title: string
  /** Each buyable variant with its tiers priced for it. */
  variants: { id: string; title: string; tiers: BreakTierPrice[] }[]
}

export type ProductOffersData = {
  productId: string
  bundle: ProductBundleData | null
  breaks: QuantityBreakData | null
}

export type PostPurchaseVariant = DrawerVariant & { offerPaise: number }

export type PostPurchaseItem = {
  productId: string
  handle: string
  title: string
  imageUrl: string | null
  variants: PostPurchaseVariant[]
}

export type PostPurchaseData = {
  title: string
  body: string
  buttonText: string
  /** The order can still take an add (false once the window closed or it was packed). */
  open: boolean
  /** When the offer closes (ISO time). */
  endsAt: string
  items: PostPurchaseItem[]
  /** Items already added to this order from the offer. */
  addedVariantIds: string[]
}
