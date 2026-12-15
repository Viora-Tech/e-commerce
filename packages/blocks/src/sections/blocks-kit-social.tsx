import type { ComponentConfig } from '@puckeditor/core'
import KitRating, { type KitRatingProps } from '../components/blocks-kit/kit-rating'
import KitReviewCards, { type KitReviewCardsProps } from '../components/blocks-kit/kit-review-cards'
import KitStat, { type KitStatProps } from '../components/blocks-kit/kit-stat'
import { blocksKitContent as copy } from '../data/blocks-kit'
import type { ReviewsLoader, StoreReviews } from '../types'
import { C, kf, kitBlock, L, num, segments, text, yesNo } from './blocks-kit-fields'

const align = () =>
  L(
    segments(kf.alignment, [
      ['left', kf.left],
      ['center', kf.center],
    ]),
  )

const clamp = (n: unknown, min: number, max: number, fallback: number) =>
  typeof n === 'number' && Number.isFinite(n)
    ? Math.min(max, Math.max(min, Math.round(n)))
    : fallback

/** The store's reviews, read once per page however many blocks ask for the summary. */
const summaryOf = (load: ReviewsLoader | undefined) => {
  let pending: Promise<StoreReviews | null> | null = null
  return () => {
    pending ??= load ? load({ limit: 1 }).catch(() => null) : Promise.resolve(null)
    return pending
  }
}

/**
 * The kit's proof blocks: Rating (the store's score from the Reviews app, or a typed one), Review
 * cards (published reviews as cards) and Stat (one number and what it counts).
 */
export function blocksKitSocial(loadReviews: ReviewsLoader | undefined) {
  const summary = summaryOf(loadReviews)
  return {
    KitRating: kitBlock(
      'KitRating',
      {
        source: C(
          segments(kf.source, [
            ['store', kf.store],
            ['fixed', kf.fixed],
          ]),
        ),
        rating: C({ ...num(kf.rating, 0, 5), visibleIf: { field: 'source', is: 'fixed' } }),
        count: C({ ...num(kf.count, 0, 1_000_000), visibleIf: { field: 'source', is: 'fixed' } }),
        showNumber: C(yesNo(kf.showNumber)),
        showCount: C(yesNo(kf.showCount)),
        size: L(
          segments(kf.size, [
            ['small', kf.small],
            ['big', kf.big],
          ]),
        ),
        alignment: align(),
      },
      {
        source: 'store',
        rating: 4.8,
        count: 0,
        showNumber: true,
        showCount: true,
        size: 'small',
        alignment: 'left',
      },
      (p) => <KitRating {...(p as unknown as KitRatingProps)} />,
      {
        resolveData: async ({ props }) => {
          if (props.source === 'fixed') return { props }
          const s = (await summary())?.summary
          return { props: { ...props, rating: s?.rating ?? 0, count: s?.count ?? 0 } }
        },
      },
    ),

    KitReviewCards: kitBlock(
      'KitReviewCards',
      {
        limit: C(num(kf.limit, 1, 24)),
        minRating: C(num(kf.minRating, 1, 5)),
        withPhotos: C(yesNo(kf.withPhotos)),
        layout: L(
          segments(kf.layout, [
            ['grid', kf.grid],
            ['row', kf.row],
          ]),
        ),
        columns: L({ ...num(kf.columns, 2, 4), visibleIf: { field: 'layout', is: 'grid' } }),
        showProduct: L(yesNo(kf.showProduct)),
        showPhoto: L(yesNo(kf.showPhoto)),
      },
      {
        limit: 6,
        minRating: 4,
        withPhotos: false,
        layout: 'grid',
        columns: 3,
        showProduct: true,
        showPhoto: false,
        reviews: [],
      },
      (p) => <KitReviewCards {...(p as unknown as KitReviewCardsProps)} />,
      {
        resolveData: async ({ props }) => {
          const got = loadReviews
            ? await loadReviews({
                limit: clamp(props.limit, 1, 24, 6),
                minRating: clamp(props.minRating, 1, 5, 4),
                withPhotos: props.withPhotos === true,
              }).catch(() => null)
            : null
          return { props: { ...props, reviews: got?.reviews ?? [] }, readOnly: { reviews: true } }
        },
      },
    ),

    KitStat: kitBlock(
      'KitStat',
      {
        value: C(text(kf.value)),
        label: C(text(kf.statLabel)),
        size: L(
          segments(kf.size, [
            ['medium', kf.medium],
            ['large', kf.large],
          ]),
        ),
        alignment: align(),
      },
      { value: copy.stat.value, label: copy.stat.label, size: 'large', alignment: 'center' },
      (p) => <KitStat {...(p as unknown as KitStatProps)} />,
    ),
  } satisfies Record<string, ComponentConfig>
}
