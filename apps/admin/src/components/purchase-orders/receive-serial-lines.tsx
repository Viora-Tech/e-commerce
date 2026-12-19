'use client'

import { remainingOf } from '@commerce/core/inventory'
import { cn } from '@commerce/ui/lib/utils'
import { Button } from '@commerce/ui/shadcn/button'
import { variantLabel } from '@/components/inventory/variant-picker'
import ProductThumb from '@/components/products/product-thumb'
import { serialsIn } from '@/components/serials/serial-list-field'
import { purchaseOrderFormContent } from '@/data/inventory'
import { receiveSerialsContent } from '@/data/serials-flows'
import { useCopy } from '@/hooks/use-copy'
import { toCount } from './form-state'
import type { ReceiveLinesProps } from './receive-table'
import UnitStepper from './unit-stepper'

type ReceiveSerialLinesProps = ReceiveLinesProps & {
  /** What was scanned for each line, as typed. */
  serials: Record<string, string>
  onAddSerials: (lineId: string) => void
}

/**
 * The outstanding lines as cards, for an order with a product that tracks serials: what is
 * accepted and rejected, and how many of the accepted units have their serial.
 */
export default function ReceiveSerialLines({
  lines,
  counts,
  onCount,
  costNote,
  serials,
  onAddSerials,
}: ReceiveSerialLinesProps) {
  // Hooks
  const { receiving: copy } = useCopy(purchaseOrderFormContent)
  const words = useCopy(receiveSerialsContent)

  // Render logic
  return (
    <ul className="flex flex-col gap-3.5">
      {lines.map((l) => {
        const left = remainingOf(l)
        const accepted = toCount(counts[l.id]?.accepted ?? '')
        const rejected = toCount(counts[l.id]?.rejected ?? '')
        const added = serialsIn(serials[l.id] ?? '').serials.length
        const over = added > accepted
        const cost = costNote(l.id)
        return (
          <li key={l.id} className="flex flex-col gap-3 rounded-lg border border-border p-3">
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
              <span className="flex min-w-0 flex-[1_1_12rem] items-center gap-3">
                <ProductThumb url={l.imageUrl} />
                <span className="flex min-w-0 flex-col">
                  <span className="line-clamp-2 text-body" title={variantLabel(l)}>
                    {variantLabel(l)}
                  </span>
                  <span className="text-caption text-muted-foreground tabular-nums">
                    {[l.sku, copy.outstanding(left)].filter(Boolean).join(' · ')}
                  </span>
                  {cost === null ? null : (
                    <span className="text-caption text-muted-foreground tabular-nums">{cost}</span>
                  )}
                </span>
              </span>
              <span className="flex flex-wrap items-center gap-x-5 gap-y-3">
                <UnitStepper
                  id={`accept-${l.id}`}
                  label={copy.accepted}
                  of={variantLabel(l)}
                  value={counts[l.id]?.accepted ?? ''}
                  onChange={(v) => onCount(l.id, 'accepted', v)}
                  max={left - rejected}
                />
                <UnitStepper
                  id={`reject-${l.id}`}
                  label={copy.rejected}
                  of={variantLabel(l)}
                  value={counts[l.id]?.rejected ?? ''}
                  onChange={(v) => onCount(l.id, 'rejected', v)}
                  max={left - accepted}
                />
              </span>
            </div>
            {l.trackSerials ? (
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
                <p
                  aria-live="polite"
                  className={cn(
                    'min-w-0 text-caption tabular-nums',
                    over ? 'text-danger' : 'text-muted-foreground',
                  )}
                >
                  {over
                    ? words.tooMany(added, accepted)
                    : accepted > 0
                      ? words.progress(added, accepted)
                      : words.acceptFirst}
                </p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={accepted === 0 && added === 0}
                  aria-label={`${added > 0 ? words.edit : words.add}: ${variantLabel(l)}`}
                  onClick={() => onAddSerials(l.id)}
                >
                  {added > 0 ? words.edit : words.add}
                </Button>
              </div>
            ) : (
              <p className="text-caption text-muted-foreground">{words.notNeeded}</p>
            )}
          </li>
        )
      })}
    </ul>
  )
}
