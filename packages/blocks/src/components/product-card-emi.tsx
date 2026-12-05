'use client'

import { use } from 'react'
import { tileEmiLine } from '../app-blocks/emi-offers-view'
import { productCardContent as copy } from '../data/product-card'
import { EmiTileContext } from '../emi-tile'

type ProductCardEmiProps = {
  /** The tile's price; null (no price yet) draws nothing. */
  pricePaise: number | null
}

/**
 * "or ₹X/month with EMI" under a product tile's price, from the EMI & pay later app's offer for
 * that price (`EmiTileContext`). "or from ₹X/month" when the amount is only worked out from the
 * price. Plain text inside the tile's link: a tap still opens the product.
 */
export default function ProductCardEmi({ pricePaise }: ProductCardEmiProps) {
  // Hooks
  const offerFor = use(EmiTileContext)

  // Early returns
  const line = offerFor && pricePaise != null ? tileEmiLine(offerFor(pricePaise)) : null
  if (!line) return null

  // Render logic
  const text = line.estimate ? copy.emiFrom(line.monthly) : copy.emi(line.monthly)

  return <p className="product-card__emi">{text}</p>
}
