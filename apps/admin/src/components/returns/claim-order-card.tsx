'use client'

import { InfoIcon } from '@commerce/ui/icons'
import { Alert, AlertDescription, AlertTitle } from '@commerce/ui/shadcn/alert'
import { Button } from '@commerce/ui/shadcn/button'
import { Field, FieldLabel } from '@commerce/ui/shadcn/field'
import { useEffect, useState } from 'react'
import DataCard from '@/components/layout/data-card'
import StatusChip from '@/components/layout/status-chip'
import RecordCombobox from '@/components/pickers/record-combobox'
import { createClaimContent } from '@/data/warranty-claims'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import { platformName } from './aftercare-types'
import type { ClaimOrder } from './claim-types'

type ClaimOrderCardProps = {
  /** The chosen order; null while staff look for one. */
  picked: ClaimOrder | null
  onPick: (orderId: string | null) => void
}

const SEARCH_DEBOUNCE_MS = 250
const RESULTS = 10

/** Finds the customer's order, then shows it with a way to change it. */
export default function ClaimOrderCard({ picked, onPick }: ClaimOrderCardProps) {
  // Hooks
  const copy = useCopy(createClaimContent)
  const fmt = useFormat()
  const [query, setQuery] = useState('')
  const [asked, setAsked] = useState('')
  useEffect(() => {
    const t = setTimeout(() => setAsked(query.trim().replace(/^#/, '')), SEARCH_DEBOUNCE_MS)
    return () => clearTimeout(t)
  }, [query])
  const { data, loading, failed } = useLoad(
    () => api.orders.list({ page: 1, perPage: RESULTS, search: asked || undefined }),
    [asked],
  )

  // Early returns
  if (picked) {
    const o = picked.order
    const from = o.importedFrom ? platformName(o.importedFrom) : null
    return (
      <DataCard
        title={
          <>
            {copy.order}
            {from ? <StatusChip tone="neutral">{copy.importedFrom(from)}</StatusChip> : null}
          </>
        }
        action={
          <Button variant="ghost" onClick={() => onPick(null)}>
            {copy.change}
          </Button>
        }
        bodyClassName="flex flex-col gap-3"
      >
        <div>
          <p className="font-medium text-body text-ink-strong">{copy.orderNumber(o.number)}</p>
          <p className="text-caption text-muted-foreground">
            {[
              copy.placedOn(fmt.date(o.placedAt)),
              picked.startFrom === 'delivered' && !picked.inherited
                ? copy.deliveredOn(fmt.date(picked.startsAt))
                : null,
              fmt.money(o.totalPaise),
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
          {picked.startFrom === 'ordered' ? (
            <p className="text-caption text-muted-foreground">{copy.unknownDelivery}</p>
          ) : null}
        </div>
        {from ? (
          <Alert>
            <InfoIcon aria-hidden="true" />
            <AlertTitle>{copy.importedTitle(from)}</AlertTitle>
            <AlertDescription>{copy.importedBody}</AlertDescription>
          </Alert>
        ) : null}
      </DataCard>
    )
  }

  // Render logic
  const items = data?.items ?? []
  const status = failed
    ? copy.searchFailed
    : items.length > 0
      ? null
      : loading
        ? copy.searching
        : copy.none

  return (
    <DataCard title={copy.order}>
      <Field>
        <FieldLabel htmlFor="claim-order">{copy.findOrder}</FieldLabel>
        <RecordCombobox
          id="claim-order"
          list="panel"
          listClassName="max-h-64"
          placeholder={copy.search}
          ariaLabel={copy.findOrder}
          query={query}
          onQueryChange={setQuery}
          items={items}
          itemKey={(o) => o.id}
          isSelected={() => false}
          status={status}
          onPick={(o) => onPick(o.id)}
          renderItem={(o) => (
            <>
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-body text-foreground">
                  {[`#${o.number}`, o.customerName ?? o.email].filter(Boolean).join(' · ')}
                </span>
                <span className="truncate text-caption text-muted-foreground">
                  {[fmt.date(o.placedAt), o.firstLineTitle].filter(Boolean).join(' · ')}
                </span>
              </span>
              <span className="shrink-0 text-body text-muted-foreground">
                {fmt.money(o.totalPaise)}
              </span>
            </>
          )}
        />
      </Field>
    </DataCard>
  )
}
