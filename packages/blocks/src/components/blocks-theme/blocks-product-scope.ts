'use client'

import { type ComponentType, createContext, type ReactNode, use } from 'react'
import type { EmiBuy } from '../../app-blocks/emi-offers-types'
import type { EmiBuyBlock } from '../../app-blocks/emi-offers-view'
import type { AddToCart, BuyNow } from '../../store-actions'
import type { NotifyMeFormProps, ProductDetail } from '../../types'
import type { UpiDiscount } from '../product-payment-signals'

/** The Back in stock app's signup form and its settings for one product. */
export type ProductNotify = Omit<NotifyMeFormProps, 'variantId'> & {
  Form: ComponentType<NotifyMeFormProps>
}

/** What the storefront's product page knows about selling the product, beyond the product. */
export type ProductSelling = {
  /** The store's discount for paying by UPI, as its checkout charges it; null: it has none. */
  upiDiscount?: UpiDiscount | null | undefined
  /** The EMI & offers strip, for the picked variant's price; unset where the store shows none. */
  UnderPrice?:
    | ComponentType<{
        pricePaise: number
        onBuy?: EmiBuy | undefined
        buyBlocked?: EmiBuyBlock | null | undefined
      }>
    | undefined
  /** The Quantity breaks app's tier cards, right above the buy buttons. */
  aboveBuy?: ReactNode
  /** The Cart drawer app's offers, when the app places them by itself. */
  belowBuy?: ReactNode
}

export type PdpVariant = ProductDetail['variants'][number]

/**
 * What the product page's blocks share (Horizon's product form): the product, the variant and
 * quantity the shopper picked, the gallery's picture, and the storefront's cart actions. Set by
 * the Product information section; outside it a product block has nothing and draws nothing.
 */
export type ProductScope = {
  product: ProductDetail | null
  variant: PdpVariant | undefined
  pick: (variantId: string) => void
  quantity: number
  setQuantity: (quantity: number) => void
  /** The gallery's picture on show (its index in `images`). */
  slide: number
  setSlide: (index: number) => void
  /** The gallery's pictures in the picked variant's order. */
  images: ProductDetail['images']
  addToCart?: AddToCart | undefined
  buyNow?: BuyNow | undefined
  editing: boolean
  /** Inside a Product block, which asks for its product itself when none is chosen. */
  chosen?: boolean | undefined
  /** The product's real rating (Reviews app, else the imported one); null without reviews. */
  rating: { rating: number; count: number } | null
  /** Set when a sold out product can take names for its return (a Product block's only). */
  notify?: ProductNotify | undefined
  /** Set on the product page only. */
  selling?: ProductSelling | undefined
}

const noop = () => undefined

export const ProductScopeContext = createContext<ProductScope>({
  product: null,
  variant: undefined,
  pick: noop,
  quantity: 1,
  setQuantity: noop,
  slide: 0,
  setSlide: noop,
  images: [],
  editing: false,
  rating: null,
})

/** The product page's shared state, for a product block. */
export function useProductScope(): ProductScope {
  return use(ProductScopeContext)
}
