import { blocksKitContent as copy } from '../../data/blocks-kit'
import { cx } from '../../slot-types'
import type { StoreReviewCard } from '../../types'
import Icon from '../icon'
import KitStars from './kit-stars'
import { WALL_CARD as W } from './review-styles'

export type KitWallCardProps = {
  review: StoreReviewCard
  showProduct: boolean
  showPhoto: boolean
  /** A narrow card of the tilted columns, or a full one of the rows. */
  small?: boolean | undefined
  /** On the theme's card colour with its shadow. */
  raised?: boolean | undefined
}

/** One review on the moving wall: photo, stars, title, words, and who wrote it under a line. */
export default function KitWallCard({
  review,
  showProduct,
  showPhoto,
  small = false,
  raised,
}: KitWallCardProps) {
  // Render logic
  const photo = showPhoto ? review.photos[0] : undefined

  return (
    <article className={cx(W.root, raised && W.raised, small ? W.small : W.big)}>
      {photo ? (
        <img
          src={photo}
          srcSet={review.photoSets?.[0]}
          sizes={small ? '15rem' : '20rem'}
          alt=""
          loading="lazy"
          decoding="async"
          className={cx(W.photo, small ? W.photoSmall : W.photoBig)}
        />
      ) : null}
      <div className={W.stars}>
        <KitStars rating={review.rating} label={copy.rating.label(String(review.rating))} />
        <span aria-hidden="true">{review.rating}</span>
      </div>
      {review.title ? <h3 className={W.title}>{review.title}</h3> : null}
      <p className={cx(W.body, small ? W.bodySmall : W.bodyBig)}>{review.body}</p>
      <footer className={W.foot}>
        <span aria-hidden="true" className={W.avatar}>
          {review.name.trim().charAt(0)}
        </span>
        <span className={W.who}>
          <span className={W.name}>{review.name}</span>
          {review.verified ? (
            <span className={W.verified}>
              <Icon name="check" size={10} />
              {copy.reviews.verified}
            </span>
          ) : null}
        </span>
      </footer>
      {!small && showProduct && review.product ? (
        <a href={`/products/${review.product.handle}`} className={W.product}>
          {review.product.title}
        </a>
      ) : null}
    </article>
  )
}
