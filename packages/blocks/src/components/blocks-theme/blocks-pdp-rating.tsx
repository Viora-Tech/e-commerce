'use client'

import { blocksProductContent as copy } from '../../data/blocks-theme-product'
import { LIT_RATING } from '../blocks-kit/product-page-styles'
import ProductRating from '../product-rating'
import BlocksCardHint from './blocks-card-hint'
import BlocksCardStars from './blocks-card-stars'
import BlocksNoProductHint from './blocks-no-product-hint'
import { useProductScope } from './blocks-product-scope'

type BlocksPdpRatingProps = {
  showCount?: boolean | undefined
  /** Without reviews: empty stars and "Be the first to review", leading to the reviews. */
  invite?: boolean | undefined
  editing?: boolean | undefined
}

/** The product's stars and review count, linking to its reviews; nothing without reviews. */
export default function BlocksPdpRating({
  showCount = true,
  invite = false,
  editing = false,
}: BlocksPdpRatingProps) {
  // Hooks
  const { product, rating } = useProductScope()

  // Early returns
  if (!product) return editing ? <BlocksNoProductHint /> : null
  if (invite)
    return (
      <div className={LIT_RATING}>
        <ProductRating value={rating?.rating ?? 0} count={rating?.count ?? 0} invite />
      </div>
    )
  if (!rating || rating.count <= 0)
    return editing ? <BlocksCardHint text={copy.hints.noReviews} /> : null

  // Render logic
  const shown = String(Math.round(rating.rating * 10) / 10)

  return (
    <a
      href="#reviews"
      className="inline-flex w-fit items-center gap-2 text-sm text-(--muted-foreground) no-underline hover:text-(--foreground)"
      aria-label={copy.ui.rating(shown, rating.count)}
    >
      <BlocksCardStars rating={rating.rating} />
      <span aria-hidden="true">{shown}</span>
      {showCount ? <span aria-hidden="true">({copy.ui.reviews(rating.count)})</span> : null}
    </a>
  )
}
