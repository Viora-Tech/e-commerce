'use client'

import { blocksCardContent as copy } from '../../data/blocks-theme-card'
import Price from '../price'
import BlocksCardHint from './blocks-card-hint'
import { cardProductOf, useCardScope } from './blocks-card-scope'
import { BOXED, PRICE } from './blocks-card-styles'

type BlocksCardPriceProps = {
  /** In the store's page inside the editor: this block's id, so a click or outline finds it. */
  blockId?: string | undefined
  /** In the theme editor (a hint shows outside a card). */
  editing?: boolean | undefined
  size?: keyof typeof PRICE.sizes | undefined
  /** The compare at price (MRP) struck through beside a sale price. */
  showCompare?: boolean | undefined
  /** The share saved after the prices ("−13%"), all on one line; never on a sold-out product. */
  saving?: boolean | undefined
  /** "From" before the lowest price when the variants' prices differ. */
  showFrom?: boolean | undefined
  /** With `saving`: a size larger, the compare at price kept on a phone, going onto a new line. */
  roomy?: boolean | undefined
  font?: 'body' | 'heading' | undefined
  /** "Sold out" in place of the price, and "Pre-order" before it. */
  status?: boolean | undefined
}

/** The card's price: the sale price, and the compare at price struck through when there is one. */
export default function BlocksCardPrice({
  blockId,
  editing = false,
  size = 'small',
  showCompare = true,
  saving = false,
  showFrom = true,
  roomy = false,
  font = 'body',
  status = false,
}: BlocksCardPriceProps) {
  // Hooks
  const scope = useCardScope()

  // Early returns
  if (!scope.inCard) return editing ? <BlocksCardHint text={copy.hints.outsideCard} /> : null
  const product = cardProductOf(scope)
  if (!product) return null

  // Render logic
  const extra = `${saving ? ` ${PRICE.saving}${roomy ? ` ${PRICE.roomy}` : ''}` : ''}${font === 'heading' ? ` ${PRICE.headingFont}` : ''}${scope.boxed ? ` ${BOXED.price}` : ''}`
  const sizeClass = PRICE.sizes[size] ?? PRICE.sizes.small

  const gone = status && product !== 'sample' && product.available <= 0 && !product.preorder
  const early = status && product !== 'sample' && Boolean(product.preorderOn || product.preorder)

  return gone ? (
    <span data-block-id={blockId} className={PRICE.status}>
      {copy.badge.soldOut}
    </span>
  ) : product === 'sample' ? (
    <div
      data-block-id={blockId}
      className={`${PRICE.sample} ${size === 'large' ? 'text-lg' : 'text-sm'}`}
    >
      <span>{copy.sample.price}</span>
      {showCompare ? <span className={PRICE.sampleCompare}>{copy.sample.compare}</span> : null}
    </div>
  ) : (
    <div
      data-block-id={blockId}
      className={`${PRICE.base} ${sizeClass} ${showCompare ? '' : PRICE.noCompare}${extra}${status ? ` ${PRICE.statusRow}` : ''}`}
    >
      {early ? <span className={PRICE.status}>{copy.badge.preorder} ·</span> : null}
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
