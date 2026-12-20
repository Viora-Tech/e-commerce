import { KitReviewWrite } from '@commerce/blocks/parts'
import type { ComponentConfig } from '@puckeditor/core'
import KitRating, { type KitRatingProps } from '../components/blocks-kit/kit-rating'
import KitReviewCards, { type KitReviewCardsProps } from '../components/blocks-kit/kit-review-cards'
import KitReviewPhotos, {
  type KitReviewPhotosProps,
} from '../components/blocks-kit/kit-review-photos'
import type { KitReviewWriteProps } from '../components/blocks-kit/kit-review-write'
import KitReviewers, { type KitReviewersProps } from '../components/blocks-kit/kit-reviewers'
import KitStat, { type KitStatProps } from '../components/blocks-kit/kit-stat'
import { blocksKitContent as copy } from '../data/blocks-kit'
import type { ReviewsLoader, StoreReviews, StoreReviewsQuery } from '../types'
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

const ask = (load: ReviewsLoader | undefined, query: StoreReviewsQuery) =>
  load ? load(query).catch(() => null) : Promise.resolve(null)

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
 * cards (published reviews as cards), Reviewers, Review photos, the Write a review button and Stat (one number and what it counts).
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
        // Added later with no default: blank keeps the usual line.
        countText: C({ ...text(kf.countText), visibleIf: { field: 'showCount', is: true } }),
        size: L(
          segments(kf.size, [
            ['small', kf.small],
            ['big', kf.big],
            ['huge', kf.huge],
          ]),
        ),
        alignment: align(),
        // Added later with no default: a rating saved before it is drawn whole.
        part: L({
          ...segments(kf.ratingPart, [
            ['all', kf.ratingAll],
            ['number', kf.ratingNumber],
            ['stars', kf.ratingStars],
          ]),
          visibleIf: { field: 'size', is: 'huge' },
        }),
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
            ['wall', kf.wall],
          ]),
        ),
        speed: L({ ...num(kf.speed, 10, 240), visibleIf: { field: 'layout', is: 'wall' } }),
        columns: L({ ...num(kf.columns, 2, 4), visibleIf: { field: 'layout', is: 'grid' } }),
        showProduct: L(yesNo(kf.showProduct)),
        showPhoto: L(yesNo(kf.showPhoto)),
        // Added later with no default: a wall saved before it draws the same.
        raised: L({ ...yesNo(kf.onCards), visibleIf: { field: 'layout', is: 'wall' } }),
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

    KitReviewers: kitBlock(
      'KitReviewers',
      // `alignment` came later with no default: reviewers saved before it stay in the middle.
      { limit: C(num(kf.reviewers, 1, 12)), alignment: align() },
      { limit: 6 },
      (p) => <KitReviewers {...(p as unknown as KitReviewersProps)} />,
      {
        resolveData: async ({ props }) => {
          const got = await ask(loadReviews, { limit: clamp(props.limit, 1, 12, 6) })
          return {
            props: { ...props, reviews: got?.reviews ?? [], total: got?.summary.count ?? 0 },
            readOnly: { reviews: true, total: true },
          }
        },
      },
    ),

    KitReviewPhotos: kitBlock(
      'KitReviewPhotos',
      {
        limit: C(num(kf.photos, 1, 20)),
        address: C(text(kf.address)),
        // Added later with no default: photos saved before them draw the same.
        seconds: C(num(kf.photoSeconds, 2, 60)),
        raised: L(yesNo(kf.onCards)),
      },
      { limit: 10, address: '' },
      (p) => <KitReviewPhotos {...(p as unknown as KitReviewPhotosProps)} />,
      {
        resolveData: async ({ props }) => {
          const got = await ask(loadReviews, {
            limit: clamp(props.limit, 1, 20, 10),
            withPhotos: true,
          })
          return { props: { ...props, reviews: got?.reviews ?? [] }, readOnly: { reviews: true } }
        },
      },
    ),

    KitReviewWrite: kitBlock(
      'KitReviewWrite',
      {
        label: C(text(kf.button)),
        title: C(text(kf.writeTitle)),
        placeholder: C(text(kf.placeholder)),
        note: C(text(kf.writeNote)),
        variant: L(
          segments(kf.look, [
            ['dark', kf.dark],
            ['line', kf.outlined],
            ['raised', kf.raised],
            ['quiet', kf.quiet],
          ]),
        ),
        caps: L(yesNo(kf.caps)),
        phoneFull: L(yesNo(kf.phoneFull)),
      },
      {
        label: copy.reviews.write.label,
        title: copy.reviews.write.title,
        placeholder: copy.reviews.write.placeholder,
        note: copy.reviews.write.note,
        variant: 'dark',
        caps: false,
        phoneFull: false,
      },
      (p) => <KitReviewWrite {...(p as unknown as KitReviewWriteProps)} />,
    ),

    KitStat: kitBlock(
      'KitStat',
      {
        value: C(text(kf.value)),
        label: C(text(kf.statLabel)),
        // Added later with no default: a stat saved before them draws the same.
        before: C(text(kf.statBefore)),
        after: C(text(kf.statAfter)),
        size: L(
          segments(kf.size, [
            ['medium', kf.medium],
            ['large', kf.large],
            ['figure', kf.figure],
          ]),
        ),
        alignment: align(),
      },
      { value: copy.stat.value, label: copy.stat.label, size: 'large', alignment: 'center' },
      (p) => <KitStat {...(p as unknown as KitStatProps)} />,
    ),
  } satisfies Record<string, ComponentConfig>
}
