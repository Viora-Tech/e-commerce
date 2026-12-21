import { KitPhotoBrowser } from '@commerce/blocks/parts'
import { blocksKitContent as copy } from '../../data/blocks-kit'
import type { StoreReviewCard } from '../../types'
import { BK } from '../blocks-theme/blocks-theme-styles'

export type KitReviewPhotosProps = {
  id?: string | undefined
  /** Reviews that have a photo. */
  reviews: StoreReviewCard[]
  limit: number
  /** Address bar text; blank shows the shop's own address. */
  address: string
  /** Seconds for each photo; held under the pointer, it then finishes the same photo's time. */
  seconds?: number | undefined
  /** The window on the theme's card colour, with a panel's corners. */
  raised?: boolean | undefined
  editing?: boolean | undefined
}

/** Customers' review photos, one at a time in a browser window. No photos, nothing. */
export default function KitReviewPhotos({
  id,
  reviews,
  limit,
  address,
  seconds,
  raised,
  editing = false,
}: KitReviewPhotosProps) {
  // Early returns
  const slides = reviews
    .flatMap((review) =>
      review.photos.map((photo, i) => ({
        key: `${review.id}-${i}`,
        photo,
        name: review.name,
        rating: review.rating,
        product: review.product,
      })),
    )
    .slice(0, Math.max(1, limit))
  if (slides.length === 0)
    return editing ? (
      <p data-block-id={id} className={`text-center text-sm ${BK.muted}`}>
        {copy.reviews.photosHint}
      </p>
    ) : null

  // Render logic
  return (
    <div data-block-id={id} className="w-full">
      <KitPhotoBrowser
        slides={slides}
        address={address}
        seconds={seconds}
        raised={raised}
        still={editing}
      />
    </div>
  )
}
