'use client'

import { cn } from '@commerce/ui/lib/utils'
import { RadioGroup, RadioGroupItem } from '@commerce/ui/shadcn/radio-group'
import CheckoutIcon from '@/components/checkout/checkout-icon'
import type { AccountReviewsContent } from '@/data/account-reviews'

type ReviewStarPickerProps = {
  value: number
  onChange: (value: number) => void
  copy: AccountReviewsContent
  /** Set after Submit with no stars picked: read out with the group. */
  invalid: boolean
  /** The id of the error line under the stars, when there is one. */
  errorId?: string | undefined
  disabled: boolean
}

const STEPS = [1, 2, 3, 4, 5]

/**
 * Five large gold stars as one radio group (Figma 1440:16109): arrow keys move between them and
 * pick, Tab leaves the group. The choice is spelled out under them ("4 of 5 · Good").
 */
export default function ReviewStarPicker({
  value,
  onChange,
  copy,
  invalid,
  errorId,
  disabled,
}: ReviewStarPickerProps) {
  // Render logic
  return (
    <div className="flex flex-col items-center gap-3">
      <span id="review-rating-label" className="sr-only">
        {copy.rating}
      </span>
      <RadioGroup
        value={value > 0 ? String(value) : null}
        onValueChange={(v) => onChange(Number(v))}
        disabled={disabled}
        aria-labelledby="review-rating-label"
        aria-invalid={invalid || undefined}
        aria-describedby={errorId}
        className="flex w-auto justify-center gap-1 sm:gap-2"
      >
        {STEPS.map((n) => (
          <span
            key={n}
            className="relative flex size-11 items-center justify-center rounded-ck transition-[scale] duration-(--duration-press) ease-out has-[:active]:scale-(--motion-press-scale) has-[:focus-visible]:[box-shadow:0_0_0_3px_var(--ck-ring)] motion-reduce:transition-none"
          >
            <RadioGroupItem
              value={String(n)}
              aria-label={copy.star(n)}
              className="absolute! inset-0 size-full! cursor-pointer rounded-ck border-0! bg-transparent! opacity-0 after:hidden"
            />
            <CheckoutIcon
              name="star"
              className={cn(
                'pointer-events-none size-9 text-ck-star transition-[fill,color] duration-150 motion-reduce:transition-none',
                n <= value ? 'fill-current' : 'text-ck-muted/60',
              )}
            />
          </span>
        ))}
      </RadioGroup>
      <p className="text-center text-[0.875rem] font-medium text-ck-star-ink" aria-live="polite">
        {value > 0 ? (
          copy.ratingValue(value)
        ) : (
          <span className="text-ck-muted">{copy.ratingNone}</span>
        )}
      </p>
    </div>
  )
}
