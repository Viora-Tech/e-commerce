import { KitReviewWall } from '@commerce/blocks/parts'
import { blocksKitContent as copy } from '../../data/blocks-kit'
import { cx } from '../../slot-types'
import type { StoreReviewCard } from '../../types'
import { BK } from '../blocks-theme/blocks-theme-styles'
import KitReviewCard from './kit-review-card'
import KitWallCard from './kit-wall-card'
import { WALL } from './review-styles'

export type KitReviewCardsProps = {
  id?: string | undefined
  reviews: StoreReviewCard[]
  /** Grid: wraps in columns; row: one swiping line; wall: cards gliding past on their own. */
  layout: 'grid' | 'row' | 'wall'
  /** Wall: seconds one pass takes. */
  speed?: number | undefined
  columns: number
  showProduct: boolean
  showPhoto: boolean
  /** Wall: cards on the theme's card colour with its shadow. */
  raised?: boolean | undefined
  editing?: boolean | undefined
}

/** The editor's stand-in cards while the store has no reviews to show. */
const SAMPLES: StoreReviewCard[] = copy.reviews.samples.map((s, i) => ({
  id: `sample-${i}`,
  rating: 5,
  title: s.title,
  body: s.body,
  name: s.name,
  verified: true,
  createdAt: '2026-01-01',
  product: null,
  photos: [],
}))

const COLS: Record<number, string> = {
  2: 'md:grid-cols-2',
  3: 'md:grid-cols-3',
  4: 'md:grid-cols-4',
}

/** Published reviews from the Reviews app as cards, in a grid or a swiping row. */
export default function KitReviewCards({
  id,
  reviews,
  layout,
  speed,
  columns,
  showProduct,
  showPhoto,
  raised,
  editing,
}: KitReviewCardsProps) {
  // Early returns
  if (reviews.length === 0 && !editing) return null

  // Render logic
  const shown = reviews.length > 0 ? reviews : SAMPLES
  if (layout === 'wall') {
    const cards = (half: number, small: boolean) =>
      shown
        .filter((_, i) => i % 2 === half)
        .map((review) => (
          <div key={review.id} className={small ? undefined : WALL.rowCard}>
            <KitWallCard
              review={review}
              showProduct={showProduct}
              showPhoto={showPhoto}
              small={small}
              raised={raised}
            />
          </div>
        ))
    const half = (n: number) => ({ big: cards(n, false), small: cards(n, true) })
    const odd = half(0)
    return (
      <div data-block-id={id} className="w-full min-w-0">
        <KitReviewWall
          odd={odd}
          even={shown.length > 1 ? half(1) : odd}
          speed={Math.max(10, Math.min(240, Number(speed) || 70))}
          still={editing === true}
        />
        {reviews.length === 0 ? (
          <p className={`mt-3 text-sm ${BK.muted}`}>{copy.reviews.hint}</p>
        ) : null}
      </div>
    )
  }
  const list =
    layout === 'row'
      ? 'flex snap-x snap-mandatory gap-4 overflow-x-auto [scrollbar-width:none] [&>*]:w-[min(20rem,80%)] [&>*]:shrink-0 [&>*]:snap-start'
      : cx('grid grid-cols-1 gap-4', COLS[columns] ?? COLS[3])

  return (
    <div data-block-id={id} className="w-full">
      <div className={list}>
        {shown.map((review) => (
          <KitReviewCard
            key={review.id}
            review={review}
            showProduct={showProduct}
            showPhoto={showPhoto}
          />
        ))}
      </div>
      {reviews.length === 0 ? (
        <p className={`mt-3 text-sm ${BK.muted}`}>{copy.reviews.hint}</p>
      ) : null}
    </div>
  )
}
