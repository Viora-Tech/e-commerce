'use client'

import { blocksProductContent as copy } from '../../data/blocks-theme-product'
import Price from '../price'
import BlocksCardHint from './blocks-card-hint'
import { PDP_PRICE } from './blocks-pdp-styles'
import { useProductScope } from './blocks-product-scope'

type BlocksPdpPriceProps = {
  size?: keyof typeof PDP_PRICE.sizes | undefined
  showCompare?: boolean | undefined
  showSaving?: boolean | undefined
  showTaxNote?: boolean | undefined
  /** The theme's own price, as its cards show it, in place of the sizes here. */
  plain?: boolean | undefined
  editing?: boolean | undefined
}

/**
 * The picked variant's price (the shared Price: market pricing kept), the compare at price struck
 * through and the saving, and "Inclusive of all taxes" when asked.
 */
export default function BlocksPdpPrice({
  size = 'medium',
  showCompare = true,
  showSaving = true,
  showTaxNote = true,
  plain = false,
  editing = false,
}: BlocksPdpPriceProps) {
  // Hooks
  const { product, variant } = useProductScope()

  // Early returns
  if (!product) return editing ? <BlocksCardHint text={copy.hints.noProduct} /> : null
  if (!variant) return null

  // Render logic
  const classes = `${PDP_PRICE.row} ${PDP_PRICE.sizes[size] ?? PDP_PRICE.sizes.medium} ${showCompare ? '' : PDP_PRICE.noCompare} ${showSaving ? '' : PDP_PRICE.noSaving}`

  return (
    <div className={PDP_PRICE.root}>
      <div className={plain ? undefined : classes}>
        <Price
          pricePaise={variant.pricePaise}
          mrpPaise={showCompare ? variant.mrpPaise : null}
          variantId={variant.id}
          percentBadge={showCompare}
          showSaving={showSaving}
        />
      </div>
      {showTaxNote ? <p className={`m-0 ${PDP_PRICE.tax}`}>{copy.ui.taxNote}</p> : null}
    </div>
  )
}
