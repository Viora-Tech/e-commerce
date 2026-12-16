'use client'

import { useBuyState } from '../../blocks-theme/use-buy-state'
import ProductStockBar from '../../product-stock-bar'
import { LIT_STOCK } from '../product-page-styles'

export type KitProductStockProps = {
  /** The bar shows at or below this many left; above it, an "In stock" chip. */
  threshold: number
}

/** How many of the picked variant are left, as words over a bar that empties. */
export default function KitProductStock({ threshold }: KitProductStockProps) {
  // Hooks
  const { variant, launching, isPreorder } = useBuyState()

  // Early returns
  if (!variant || launching) return null

  return (
    <div className={`w-full empty:hidden ${LIT_STOCK}`}>
      <ProductStockBar
        available={variant.available}
        purchasable={variant.purchasable}
        threshold={threshold}
        preorder={isPreorder}
      />
    </div>
  )
}
