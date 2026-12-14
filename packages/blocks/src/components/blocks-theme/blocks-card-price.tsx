'use client'

import { blocksCardContent as copy } from '../../data/blocks-theme-card'
import Price from '../price'
import BlocksCardHint from './blocks-card-hint'
import { cardProductOf, useCardScope } from './blocks-card-scope'
import { PRICE } from './blocks-card-styles'

type BlocksCardPriceProps = {
  /** In the theme editor (a hint shows outside a card). */
  editing?: boolean | undefined
  size?: keyof typeof PRICE.sizes | undefined
  /** The compare at price (MRP) struck through beside a sale price. */
  showCompare?: boolean | undefined
}

/** The card's price: the sale price, and the compare at price struck through when there is one. */
export default function BlocksCardPrice({
  editing = false,
  size = 'small',
  showCompare = true,
}: BlocksCardPriceProps) {
  // Hooks
  const scope = useCardScope()

  // Early returns
  if (!scope.inCard) return editing ? <BlocksCardHint text={copy.hints.outsideCard} /> : null
  const product = cardProductOf(scope)
  if (!product) return null

  // Render logic
  const sizeClass = PRICE.sizes[size] ?? PRICE.sizes.small

  return product === 'sample' ? (
    <div className={`${PRICE.sample} ${size === 'large' ? 'text-lg' : 'text-sm'}`}>
      <span>{copy.sample.price}</span>
      {showCompare ? <span className={PRICE.sampleCompare}>{copy.sample.compare}</span> : null}
    </div>
  ) : (
    <div className={`${PRICE.base} ${sizeClass} ${showCompare ? '' : PRICE.noCompare}`}>
      <Price
        pricePaise={product.pricePaise}
        mrpPaise={showCompare ? product.mrpPaise : null}
        showSaving={false}
        variantId={product.quickAddVariantId}
        variants={product.variantPrices}
      />
    </div>
  )
}
