import type { ReactNode } from 'react'
import type { ReviewsWidgetContext } from '../../../types'
import ReviewsWidget from '../../reviews/reviews-widget'
import RichCopy from '../../rich-copy'
import { REVIEWS_CARD } from '../product-page-styles'

type KitProductReviewsProps = {
  /** Set by the product page while the Reviews app is on. */
  reviews: ReviewsWidgetContext | undefined
  /** Said in its place without the app. */
  text: ReactNode
}

/** The product's reviews from the Reviews app, with its form, in a card. */
export default function KitProductReviews({ reviews, text }: KitProductReviewsProps) {
  return (
    <div id="reviews" className={`scroll-mt-28 ${REVIEWS_CARD}`}>
      {reviews ? <ReviewsWidget context={reviews} /> : <RichCopy value={text} className="rte" />}
    </div>
  )
}
