'use client'

import { blocksCardContent as copy } from '../../data/blocks-theme-card'
import BlocksCardHint from './blocks-card-hint'
import { cardProductOf, useCardScope } from './blocks-card-scope'
import BlocksCardStars from './blocks-card-stars'
import { RATING } from './blocks-card-styles'

type BlocksCardRatingProps = {
  /** In the store's page inside the editor: this block's id, so a click or outline finds it. */
  blockId?: string | undefined
  /** In the theme editor (a hint shows outside a card). */
  editing?: boolean | undefined
  showCount?: boolean | undefined
  /** The score beside the stars ("4.5"). */
  showValue?: boolean | undefined
  accent?: boolean | undefined
}

/** The product's stars and review count (Reviews app); nothing when it has no reviews yet. */
export default function BlocksCardRating({
  blockId,
  editing = false,
  showCount = true,
  showValue = false,
  accent = false,
}: BlocksCardRatingProps) {
  // Hooks
  const scope = useCardScope()

  // Early returns
  if (!scope.inCard) return editing ? <BlocksCardHint text={copy.hints.outsideCard} /> : null
  const product = cardProductOf(scope)
  if (!product) return null
  const rating = product === 'sample' ? { average: 4.5, count: copy.sample.count } : product.rating
  if (!rating || rating.count <= 0 || rating.average <= 0) return null

  // Render logic
  const shown = String(Math.round(rating.average * 10) / 10)

  return (
    <div
      data-block-id={blockId}
      className={RATING.row}
      role="img"
      aria-label={copy.rating.label(shown, rating.count)}
    >
      <BlocksCardStars rating={rating.average} accent={accent} />
      {showValue ? (
        <span aria-hidden="true" className={RATING.value}>
          {shown}
        </span>
      ) : null}
      {showCount ? <span aria-hidden="true">({rating.count})</span> : null}
    </div>
  )
}
