'use client'

import { blocksCardContent as copy } from '../../data/blocks-theme-card'
import BlocksCardHint from './blocks-card-hint'
import { cardProductOf, useCardScope } from './blocks-card-scope'
import { TITLE } from './blocks-card-styles'

type BlocksCardTitleProps = {
  /** In the theme editor (a hint shows outside a card). */
  editing?: boolean | undefined
  size?: keyof typeof TITLE.sizes | undefined
  lines?: keyof typeof TITLE.lines | undefined
  showVendor?: boolean | undefined
}

/**
 * The card's product title, which is the card's link: its box stretches over the whole card, so
 * the picture and the space around open the product too. The brand can sit above it.
 */
export default function BlocksCardTitle({
  editing = false,
  size = 'small',
  lines = 'two',
  showVendor = false,
}: BlocksCardTitleProps) {
  // Hooks
  const scope = useCardScope()

  // Early returns
  if (!scope.inCard) return editing ? <BlocksCardHint text={copy.hints.outsideCard} /> : null
  const product = cardProductOf(scope)
  if (!product) return null

  // Render logic
  const sample = product === 'sample'
  const title = sample ? copy.sample.title : product.title
  const vendor = sample ? copy.sample.vendor : product.vendor
  const classes = `${TITLE.base} ${TITLE.sizes[size] ?? TITLE.sizes.small} ${TITLE.lines[lines] ?? ''}`

  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      {showVendor && vendor ? <span className={TITLE.vendor}>{vendor}</span> : null}
      <h3 className={classes}>
        {sample ? (
          title
        ) : (
          <a href={`/products/${product.handle}`} className={TITLE.link}>
            {title}
          </a>
        )}
      </h3>
    </div>
  )
}
