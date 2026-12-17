'use client'

import { Button } from '@commerce/ui/shadcn/button'
import type { ReactNode } from 'react'
import ProductThumb from '@/components/products/product-thumb'
import { cartUpsellSuggestionsContent } from '@/data/cart-upsell-suggestions'
import { useCopy } from '@/hooks/use-copy'

/** A product in the list being changed; `id` is the product's. No reason: added by hand. */
export type EditedPick = { id: string; title: string; imageUrl: string | null; reason: string }

type SuggestionPickRowProps = {
  pick: EditedPick
  position: number
  handle: ReactNode
  disabled: boolean
  onRemove: () => void
}

/** One offered product: the grip, its place, picture, name and why, and Remove. */
export default function SuggestionPickRow({
  pick,
  position,
  handle,
  disabled,
  onRemove,
}: SuggestionPickRowProps) {
  // Hooks
  const { edit: copy } = useCopy(cartUpsellSuggestionsContent)

  // Render logic
  return (
    <div className="flex items-center gap-3 rounded-lg border border-line bg-card px-3 py-2.5">
      {handle}
      <span className="w-4 shrink-0 text-center text-body text-muted-foreground tabular-nums">
        {position}
      </span>
      <ProductThumb url={pick.imageUrl} className="size-10" />
      <div className="flex min-w-0 flex-1 flex-col">
        <p className="text-body font-medium wrap-anywhere text-ink-strong">{pick.title}</p>
        <p className="text-caption text-muted-foreground">{pick.reason || copy.addedByYou}</p>
      </div>
      <Button
        variant="ghost"
        size="sm"
        aria-label={copy.removeLabel(pick.title)}
        disabled={disabled}
        onClick={onRemove}
      >
        {copy.remove}
      </Button>
    </div>
  )
}
