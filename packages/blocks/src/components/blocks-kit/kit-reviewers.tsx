import { blocksKitContent as copy } from '../../data/blocks-kit'
import { cx } from '../../slot-types'
import type { StoreReviewCard } from '../../types'
import { BK } from '../blocks-theme/blocks-theme-styles'
import { REVIEWERS } from './review-styles'

export type KitReviewersProps = {
  id?: string | undefined
  reviews: StoreReviewCard[]
  /** Every published review, for the "+12" at the end. */
  total: number
  alignment?: 'left' | 'center' | undefined
  editing?: boolean | undefined
}

/** The latest reviewers as a row of round initials; pointing at one tells who and about what. */
export default function KitReviewers({
  id,
  reviews,
  total,
  alignment,
  editing,
}: KitReviewersProps) {
  // Early returns
  if (reviews.length === 0)
    return editing ? (
      <p data-block-id={id} className={`text-center text-sm ${BK.muted}`}>
        {copy.reviews.reviewersHint}
      </p>
    ) : null

  // Render logic
  const more = total - reviews.length

  return (
    <div data-block-id={id} className={alignment === 'left' ? REVIEWERS.left : REVIEWERS.row}>
      {reviews.map((review, i) => (
        <button
          type="button"
          key={review.id}
          className={cx(REVIEWERS.item, REVIEWERS.person)}
          style={{ background: `hsl(${((i + 1) * 53) % 360} 45% 45%)` }}
        >
          <span aria-hidden="true">{review.name.trim().charAt(0).toUpperCase()}</span>
          <span className={REVIEWERS.tip}>
            <b className={REVIEWERS.tipName}>{review.name}</b>
            {[`${review.rating}★`, review.product?.title].filter(Boolean).join(' · ')}
          </span>
        </button>
      ))}
      {more > 0 ? <span className={cx(REVIEWERS.item, REVIEWERS.more)}>{`+${more}`}</span> : null}
    </div>
  )
}
