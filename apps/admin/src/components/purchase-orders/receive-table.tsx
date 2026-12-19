'use client'

import { remainingOf } from '@commerce/core/inventory'
import { Input } from '@commerce/ui/shadcn/input'
import { variantLabel } from '@/components/inventory/variant-picker'
import KitThumb from '@/components/kit/kit-thumb'
import { purchaseOrderFormContent } from '@/data/inventory'
import { useCopy } from '@/hooks/use-copy'
import type { LoadedPurchaseOrder } from './form-state'

export type ReceiveLine = LoadedPurchaseOrder['lines'][number]
export type ReceiveCounts = Record<string, { accepted: string; rejected: string }>

export type ReceiveLinesProps = {
  lines: ReceiveLine[]
  counts: ReceiveCounts
  onCount: (lineId: string, key: 'accepted' | 'rejected', value: string) => void
  /** What the product's cost becomes ("Cost ₹4,100 → ₹4,250"); null while nothing is accepted. */
  costNote: (lineId: string) => string | null
}

/** Accept and Reject per outstanding line, for an order where no product tracks serials. */
export default function ReceiveTable({ lines, counts, onCount, costNote }: ReceiveLinesProps) {
  // Hooks
  const { receiving: copy } = useCopy(purchaseOrderFormContent)

  // Render logic
  return (
    <ul className="flex max-h-[26rem] flex-col overflow-y-auto">
      <li className="grid grid-cols-[minmax(0,1fr)_4.5rem_4.5rem] gap-3 pb-2 text-caption font-medium text-muted-foreground">
        <span />
        <span className="text-right">{copy.accepted}</span>
        <span className="text-right">{copy.rejected}</span>
      </li>
      {lines.map((l) => {
        const cost = costNote(l.id)
        return (
          <li
            key={l.id}
            className="grid grid-cols-[minmax(0,1fr)_4.5rem_4.5rem] items-center gap-3 border-line border-b py-2 last:border-b-0"
          >
            <span className="flex min-w-0 items-center gap-3">
              <KitThumb src={l.imageUrl} alt="" />
              <span className="flex min-w-0 flex-col">
                <span className="line-clamp-2 text-body">{variantLabel(l)}</span>
                <span className="text-caption text-muted-foreground">
                  {copy.outstanding(remainingOf(l))}
                </span>
                {cost === null ? null : (
                  <span className="text-caption text-muted-foreground tabular-nums">{cost}</span>
                )}
              </span>
            </span>
            <Input
              aria-label={`${copy.accepted}: ${variantLabel(l)}`}
              value={counts[l.id]?.accepted ?? ''}
              inputMode="numeric"
              placeholder="0"
              className="text-right tabular-nums"
              onChange={(e) => onCount(l.id, 'accepted', e.target.value)}
            />
            <Input
              aria-label={`${copy.rejected}: ${variantLabel(l)}`}
              value={counts[l.id]?.rejected ?? ''}
              inputMode="numeric"
              placeholder="0"
              className="text-right tabular-nums"
              onChange={(e) => onCount(l.id, 'rejected', e.target.value)}
            />
          </li>
        )
      })}
    </ul>
  )
}
