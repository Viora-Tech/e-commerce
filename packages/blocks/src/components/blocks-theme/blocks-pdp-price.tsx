'use client'

import { blocksProductContent as copy } from '../../data/blocks-theme-product'
import { LIT_PRICE } from '../blocks-kit/product-page-styles'
import Price from '../price'
import BlocksNoProductHint from './blocks-no-product-hint'
import { PDP_PRICE } from './blocks-pdp-styles'
import { useProductScope } from './blocks-product-scope'

type BlocksPdpPriceProps = {
  /** In the store's page inside the editor: this block's id, so a click or outline finds it. */
  blockId?: string | undefined
  size?: keyof typeof PDP_PRICE.sizes | 'buyBox' | undefined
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
  blockId,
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
  if (!product) return editing ? <BlocksNoProductHint /> : null
  if (!variant) return null

  // Render logic
  const classes =
    size === 'buyBox'
      ? LIT_PRICE
      : `${PDP_PRICE.row} ${PDP_PRICE.sizes[size] ?? PDP_PRICE.sizes.medium} ${showCompare ? '' : PDP_PRICE.noCompare} ${showSaving ? '' : PDP_PRICE.noSaving}`

  return (
    <div
      data-block-id={blockId}
      className={size === 'buyBox' ? `${PDP_PRICE.root} -mt-2!` : PDP_PRICE.root}
    >
      <div className={plain ? undefined : classes}>
        <Price
          pricePaise={variant.pricePaise}
          mrpPaise={showCompare ? variant.mrpPaise : null}
          variantId={variant.id}
          percentBadge={showCompare}
          showSaving={showSaving}
          lowest30dPaise={showCompare ? variant.lowest30dPaise : null}
        />
      </div>
      {showTaxNote ? <p className={`m-0 ${PDP_PRICE.tax}`}>{copy.ui.taxNote}</p> : null}
    </div>
  )
}
