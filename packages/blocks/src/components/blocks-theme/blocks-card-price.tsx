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
  /** The share saved after the prices ("−13%"), all on one line; never on a sold-out product. */
  saving?: boolean | undefined
  /** "From" before the lowest price when the variants' prices differ. */
  showFrom?: boolean | undefined
  font?: 'body' | 'heading' | undefined
}

/** The card's price: the sale price, and the compare at price struck through when there is one. */
export default function BlocksCardPrice({
  editing = false,
  size = 'small',
  showCompare = true,
  saving = false,
  showFrom = true,
  font = 'body',
}: BlocksCardPriceProps) {
  // Hooks
  const scope = useCardScope()

  // Early returns
  if (!scope.inCard) return editing ? <BlocksCardHint text={copy.hints.outsideCard} /> : null
  const product = cardProductOf(scope)
  if (!product) return null

  // Render logic
  const extra = `${saving ? ` ${PRICE.saving}` : ''}${font === 'heading' ? ` ${PRICE.headingFont}` : ''}`
  const sizeClass = PRICE.sizes[size] ?? PRICE.sizes.small

  return product === 'sample' ? (
    <div className={`${PRICE.sample} ${size === 'large' ? 'text-lg' : 'text-sm'}`}>
      <span>{copy.sample.price}</span>
      {showCompare ? <span className={PRICE.sampleCompare}>{copy.sample.compare}</span> : null}
    </div>
  ) : (
    <div className={`${PRICE.base} ${sizeClass} ${showCompare ? '' : PRICE.noCompare}${extra}`}>
      <Price
        pricePaise={product.pricePaise}
        mrpPaise={showCompare ? product.mrpPaise : null}
        showSaving={false}
        showFrom={showFrom}
        percentBadge={saving && (product.available > 0 || Boolean(product.preorder))}
        variantId={product.quickAddVariantId}
        variants={product.variantPrices}
      />
    </div>
  )
}
