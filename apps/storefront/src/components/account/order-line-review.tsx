import type { ShopperOrderLine } from '@commerce/core'
import { accountReviewWords } from '@/lib/account-review-words'
import type { OrderReviewItem } from '@/lib/account-reviews'
import ReviewSheet from './review-sheet'
import ReviewStars from './review-stars'

type OrderLineReviewProps = {
  item: OrderReviewItem
  line: ShopperOrderLine
  orderNumber: number
  knownName: string
  maxPhotos: number
  locale: string
}

/** Under a delivered item: "Leave a review", or "You reviewed this" with the stars given. */
export default function OrderLineReview({
  item,
  line,
  orderNumber,
  knownName,
  maxPhotos,
  locale,
}: OrderLineReviewProps) {
  // Helpers
  const copy = accountReviewWords(locale)

  // Early returns
  if (item.reviewed !== null) {
    return (
      <p className="flex items-center gap-2 pt-1 text-[0.8125rem] text-ck-muted">
        <ReviewStars rating={item.reviewed} label={copy.reviewedStars(item.reviewed)} />
        {copy.reviewed}
      </p>
    )
  }

  // Render logic
  return (
    <div className="pt-1.5">
      <ReviewSheet
        orderNumber={orderNumber}
        productId={item.productId}
        productTitle={line.title}
        variantTitle={
          line.variantTitle && line.variantTitle !== 'Default' ? line.variantTitle : null
        }
        imageUrl={line.imageUrl}
        knownName={knownName}
        maxPhotos={maxPhotos}
        locale={locale}
      />
    </div>
  )
}
