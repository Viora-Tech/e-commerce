'use client'

import { MAX_EDITED_PICKS } from '@commerce/core/cart-upsell'
import { Plus } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { useState } from 'react'
import { itemTabs } from '@/components/discounts/pick-sources'
import DataCard from '@/components/layout/data-card'
import SortableStack from '@/components/layout/sortable-stack'
import ResourcePickDialog from '@/components/pickers/resource-pick-dialog'
import type { PickResult } from '@/components/pickers/resource-pick-types'
import { cartUpsellSuggestionsContent } from '@/data/cart-upsell-suggestions'
import { reorderLabels } from '@/data/common'
import { discountFormContent } from '@/data/discounts'
import { useCopy, useLocale } from '@/hooks/use-copy'
import SuggestionPickRow, { type EditedPick } from './suggestion-pick-row'

type SuggestionPicksCardProps = {
  /** The product in the cart: it is never offered with itself. */
  productId: string
  title: string
  picks: EditedPick[]
  /** AI is picking for this product now. */
  picking: boolean
  busy: boolean
  onChange: (picks: EditedPick[]) => void
  /** Left out when AI is off or the credits do not cover it. */
  onPickAgain: (() => void) | undefined
}

/** What the cart offers with one product: drag to order, remove, add from the catalogue. */
export default function SuggestionPicksCard({
  productId,
  title,
  picks,
  picking,
  busy,
  onChange,
  onPickAgain,
}: SuggestionPicksCardProps) {
  // Hooks
  const { edit: copy } = useCopy(cartUpsellSuggestionsContent)
  const { value: picker } = useCopy(discountFormContent)
  const sortLabels = useCopy(reorderLabels)
  const locale = useLocale()
  const [adding, setAdding] = useState(false)

  // Event handlers
  const handleAdded = (result: PickResult) => {
    setAdding(false)
    const chosen = new Set(result.ids)
    const has = new Set([productId, ...picks.map((p) => p.id)])
    const added = result.items
      .filter((i) => chosen.has(i.id) && !has.has(i.id))
      .map((i) => ({ id: i.id, title: i.title, imageUrl: i.imageUrl ?? null, reason: '' }))
    onChange([...picks.filter((p) => chosen.has(p.id)), ...added].slice(0, MAX_EDITED_PICKS))
  }

  // Render logic
  return (
    <DataCard
      title={title}
      subtitle={copy.body}
      className="h-auto"
      action={
        onPickAgain || picking ? (
          <Button
            variant="outline"
            size="sm"
            loading={picking}
            disabled={busy}
            onClick={onPickAgain}
          >
            {picking ? copy.picking : copy.again}
          </Button>
        ) : null
      }
    >
      <div className="flex flex-col items-start gap-3">
        {picks.length > 0 ? (
          <SortableStack
            items={picks}
            onReorder={onChange}
            getTitle={(p) => p.title}
            labels={sortLabels}
            className="flex w-full flex-col gap-2"
            renderItem={(pick, { handle }) => (
              <SuggestionPickRow
                pick={pick}
                position={picks.findIndex((p) => p.id === pick.id) + 1}
                handle={handle}
                disabled={busy}
                onRemove={() => onChange(picks.filter((p) => p.id !== pick.id))}
              />
            )}
          />
        ) : (
          <p className="text-body text-muted-foreground">{copy.empty}</p>
        )}
        {picks.length >= MAX_EDITED_PICKS ? (
          <p className="text-caption text-muted-foreground">{copy.full(MAX_EDITED_PICKS)}</p>
        ) : (
          <Button variant="outline" size="sm" disabled={busy} onClick={() => setAdding(true)}>
            <Plus aria-hidden />
            {copy.add}
          </Button>
        )}
      </div>
      <ResourcePickDialog
        open={adding}
        title={copy.addTitle}
        tabs={itemTabs(picker, locale).slice(0, 1)}
        selected={{ tab: 'products', ids: picks.map((p) => p.id) }}
        onClose={() => setAdding(false)}
        onDone={handleAdded}
      />
    </DataCard>
  )
}
