import { cn } from '@commerce/ui/lib/utils'
import CheckoutIcon from '@/components/checkout/checkout-icon'

type ReviewStarsProps = {
  /** 1 to 5. */
  rating: number
  /** Read out in place of the stars: "You gave it 4 of 5 stars". */
  label: string
  className?: string
}

const STEPS = [1, 2, 3, 4, 5]

/** Five small gold stars, the first `rating` filled; one label for screen readers. */
export default function ReviewStars({ rating, label, className }: ReviewStarsProps) {
  return (
    <span
      role="img"
      aria-label={label}
      className={cn('inline-flex items-center gap-0.5', className)}
    >
      {STEPS.map((n) => (
        <CheckoutIcon
          key={n}
          name="star"
          className={cn('size-3.5 text-ck-star', n <= rating ? 'fill-current' : 'opacity-60')}
        />
      ))}
    </span>
  )
}
