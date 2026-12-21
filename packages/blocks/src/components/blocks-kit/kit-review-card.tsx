import { blocksKitContent as copy } from '../../data/blocks-kit'
import type { StoreReviewCard } from '../../types'
import { BK } from '../blocks-theme/blocks-theme-styles'
import Icon from '../icon'
import KitStars from './kit-stars'

export type KitReviewCardProps = {
  review: StoreReviewCard
  showProduct: boolean
  showPhoto: boolean
}

/** One customer review on a card: stars, title, words, who wrote it and the product. */
export default function KitReviewCard({ review, showProduct, showPhoto }: KitReviewCardProps) {
  // Render logic
  const photo = showPhoto ? review.photos[0] : undefined

  return (
    <article className="flex h-full flex-col gap-3 rounded-(--radius) border-(length:--border-width) border-(--border) bg-(--background) p-5">
      {photo ? (
        <img
          src={photo}
          srcSet={review.photoSets?.[0]}
          sizes="(min-width: 48rem) 30rem, 100vw"
          alt=""
          loading="lazy"
          className="aspect-square w-full rounded-[calc(var(--radius)*0.75)] object-cover"
        />
      ) : null}
      <KitStars rating={review.rating} label={copy.rating.label(String(review.rating))} />
      {review.title ? (
        <h3 className="font-(family-name:--font-heading) text-base text-(--foreground)">
          {review.title}
        </h3>
      ) : null}
      <p className={`line-clamp-5 text-sm ${BK.body}`}>{review.body}</p>
      <div className={`mt-auto flex flex-wrap items-center gap-x-2 gap-y-1 text-xs ${BK.muted}`}>
        <span className="text-(--foreground)">{review.name}</span>
        {review.verified ? (
          <span className="inline-flex items-center gap-1">
            <Icon name="check" size={12} />
            {copy.reviews.verified}
          </span>
        ) : null}
        {showProduct && review.product ? <span>· {review.product.title}</span> : null}
      </div>
    </article>
  )
}
