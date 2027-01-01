'use client'

import { Field, FieldDescription, FieldLabel } from '@commerce/ui/shadcn/field'
import { useEffect, useState } from 'react'
import RecordCombobox from '@/components/pickers/record-combobox'
import { orderReplacementContent } from '@/data/order-replacement'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'

export type OldOrder = Awaited<ReturnType<typeof api.orders.replacementCandidates>>[number]

type OldOrderPickerProps = {
  /** The replacement: its customer's orders are listed first. */
  orderId: string
  value: OldOrder | null
  onPick: (order: OldOrder) => void
}

const SEARCH_DEBOUNCE_MS = 250

/** Finds the faulty order by its number; the same customer's orders are there before typing. */
export default function OldOrderPicker({ orderId, value, onPick }: OldOrderPickerProps) {
  // Hooks
  const { dialog: copy } = useCopy(orderReplacementContent)
  const fmt = useFormat()
  const [query, setQuery] = useState('')
  const [asked, setAsked] = useState('')
  useEffect(() => {
    const t = setTimeout(() => setAsked(query.trim().replace(/^#/, '')), SEARCH_DEBOUNCE_MS)
    return () => clearTimeout(t)
  }, [query])
  const { data, loading, failed } = useLoad(
    () => api.orders.replacementCandidates({ orderId, query: asked || undefined }),
    [orderId, asked],
  )

  // Render logic
  const items = data ?? []
  const status = failed
    ? copy.searchFailed
    : items.length > 0
      ? null
      : loading
        ? copy.searching
        : copy.none

  return (
    <Field>
      <FieldLabel htmlFor="replacement-old-order">{copy.oldOrder}</FieldLabel>
      <RecordCombobox
        id="replacement-old-order"
        list="panel"
        listClassName="max-h-48"
        placeholder={copy.search}
        ariaLabel={copy.oldOrder}
        query={query}
        onQueryChange={setQuery}
        items={items}
        itemKey={(o) => o.id}
        isSelected={(o) => value?.id === o.id}
        status={status}
        onPick={onPick}
        renderItem={(o) => (
          <>
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-body text-foreground">
                {[`#${o.number}`, o.name || copy.noName].join(' · ')}
              </span>
              <span className="truncate text-caption text-muted-foreground">
                {[fmt.date(o.placedAt), o.imported ? copy.imported : null, o.item]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            </span>
            <span className="shrink-0 text-body text-muted-foreground">
              {fmt.money(o.totalPaise)}
            </span>
          </>
        )}
      />
      <FieldDescription>{copy.sameCustomer}</FieldDescription>
    </Field>
  )
}
