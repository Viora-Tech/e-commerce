'use client'

import { type ReactNode, useEffect, useState } from 'react'
import { galleryForVariant, slideForVariant, variantImageUrls } from '../../product-gallery-order'
import { announceVariant } from '../../product-variant-event'
import type { AddToCart, BuyNow } from '../../store-actions'
import type { ProductDetail } from '../../types'
import { type ProductScope, ProductScopeContext } from './blocks-product-scope'

type BlocksProductProviderProps = {
  /** The page's product, its image variants already expanded (`withImageVariants`). */
  product: ProductDetail | null
  addToCart?: AddToCart | undefined
  buyNow?: BuyNow | undefined
  editing: boolean
  chosen?: boolean | undefined
  rating: { rating: number; count: number } | null
  notify?: ProductScope['notify']
  selling?: ProductScope['selling']
  children: ReactNode
}

const firstVariant = (product: ProductDetail | null) =>
  product?.variants.find((v) => v.purchasable) ?? product?.variants[0]

/**
 * The Product information section's state (the picked variant, quantity and picture), shared by
 * every product block inside it, wherever the merchant moved them. Picking a variant fires
 * `variant:changed`, so the sticky add to cart bar follows, as with the older product page.
 */
export default function BlocksProductProvider({
  product,
  addToCart,
  buyNow,
  editing,
  chosen,
  rating,
  notify,
  selling,
  children,
}: BlocksProductProviderProps) {
  // Hooks
  const [variantId, setVariantId] = useState(() => firstVariant(product)?.id)
  const [quantity, setQuantity] = useState(1)
  const [slide, setSlide] = useState(() =>
    slideForVariant(
      galleryForVariant(product?.images ?? [], firstVariant(product)),
      firstVariant(product),
    ),
  )

  useEffect(() => {
    if (product && variantId) announceVariant({ productId: product.id, variantId })
  }, [product, variantId])

  // Event handlers
  const handlePick = (id: string) => {
    const next = product?.variants.find((v) => v.id === id)
    if (!next) return
    setVariantId(id)
    // A variant with its own pictures shows them first; one without keeps the picture on show.
    if (variantImageUrls(next).length > 0)
      setSlide(slideForVariant(galleryForVariant(product?.images ?? [], next), next))
  }

  // Render logic
  const variant = product?.variants.find((v) => v.id === variantId) ?? firstVariant(product)
  const scope: ProductScope = {
    product,
    variant,
    pick: handlePick,
    quantity,
    setQuantity,
    slide,
    setSlide,
    images: galleryForVariant(product?.images ?? [], variant),
    addToCart,
    buyNow,
    editing,
    chosen,
    rating,
    notify,
    selling,
  }

  return <ProductScopeContext value={scope}>{children}</ProductScopeContext>
}
