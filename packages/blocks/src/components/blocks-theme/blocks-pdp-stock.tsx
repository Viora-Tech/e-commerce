'use client'

import { blocksProductContent as copy } from '../../data/blocks-theme-product'
import { variantOnPreorder } from '../../preorder-state'
import BlocksCardHint from './blocks-card-hint'
import { STOCK } from './blocks-pdp-styles'
import { useProductScope } from './blocks-product-scope'

type BlocksPdpStockProps = {
  /** "Only N left" below this many in stock. */
  threshold?: number | undefined
  editing?: boolean | undefined
}

/** The picked variant's stock in a word: in stock, only a few left, pre-order or out of stock. */
export default function BlocksPdpStock({ threshold = 5, editing = false }: BlocksPdpStockProps) {
  // Hooks
  const { product, variant } = useProductScope()

  // Early returns
  if (!product) return editing ? <BlocksCardHint text={copy.hints.noProduct} /> : null
  if (!variant) return null

  // Render logic
  const preorder = variantOnPreorder(product, variant)
  const low = variant.available > 0 && variant.available <= threshold
  const [tone, text] = preorder
    ? [STOCK.low, copy.ui.preorder]
    : variant.available <= 0 && !variant.purchasable
      ? [STOCK.out, copy.ui.outOfStock]
      : low
        ? [STOCK.low, copy.ui.lowStock(variant.available)]
        : [STOCK.in, copy.ui.inStock]

  return (
    <p className={`m-0 ${STOCK.root}`} aria-live="polite">
      <span className={`${STOCK.dot} ${tone}`} aria-hidden="true" />
      {text}
    </p>
  )
}
