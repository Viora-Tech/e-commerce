'use client'

import { MAX_EDITED_PICKS } from '@commerce/core/cart-upsell'
import { Button } from '@commerce/ui/shadcn/button'
import DataCard from '@/components/layout/data-card'
import { cartUpsellSuggestionsContent } from '@/data/cart-upsell-suggestions'
import { useCopy } from '@/hooks/use-copy'
import type { SuggestionProduct } from './suggestions-types'

export type LeftOut = SuggestionProduct['leftOut'][number]

type SuggestionLeftOutCardProps = {
  items: LeftOut[]
  /** How many products are offered now; a full list takes no more. */
  count: number
  disabled: boolean
  onAdd: (item: LeftOut) => void
}

/** What was not offered and why. A Never suggest product has no button: that list decides. */
export default function SuggestionLeftOutCard({
  items,
  count,
  disabled,
  onAdd,
}: SuggestionLeftOutCardProps) {
  // Hooks
  const { edit: copy } = useCopy(cartUpsellSuggestionsContent)

  // Render logic
  const full = count >= MAX_EDITED_PICKS
  return (
    <DataCard title={copy.leftOut} className="h-auto">
      <ul className="flex flex-col gap-3">
        {items.map((item) => (
          <li key={`${item.why}-${item.productId}`} className="flex items-center gap-3">
            <div className="flex min-w-0 flex-1 flex-col">
              <p className="text-body font-medium wrap-anywhere text-ink-strong">{item.title}</p>
              <p className="text-caption text-muted-foreground">
                {item.why === 'never' ? copy.leftWhy.never : copy.leftWhy[item.why](item.reason)}
              </p>
            </div>
            {item.why === 'never' || full ? null : (
              <Button
                variant="ghost"
                size="sm"
                aria-label={copy.addAnywayLabel(item.title)}
                disabled={disabled}
                onClick={() => onAdd(item)}
              >
                {copy.addAnyway}
              </Button>
            )}
          </li>
        ))}
      </ul>
    </DataCard>
  )
}
