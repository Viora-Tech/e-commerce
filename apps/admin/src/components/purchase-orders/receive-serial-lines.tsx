'use client'

import { remainingOf } from '@commerce/core/inventory'
import { variantLabel } from '@/components/inventory/variant-picker'
import ProductThumb from '@/components/products/product-thumb'
import { serialsIn } from '@/components/serials/serial-list-field'
import { purchaseOrderFormContent } from '@/data/inventory'
import { receiveSerialsContent } from '@/data/serials-flows'
import { useCopy } from '@/hooks/use-copy'
import { toCount } from './form-state'
import ReceiveLineSerials from './receive-line-serials'
import type { ReceiveLinesProps } from './receive-table'
import UnitStepper from './unit-stepper'
import type { ReceivingNumbers } from './use-receiving-numbers'

type ReceiveSerialLinesProps = ReceiveLinesProps & {
  /** What was scanned for each line, as typed. */
  serials: Record<string, string>
  onAddSerials: (lineId: string) => void
  /** Our own numbers made for each line. */
  numbers: ReceivingNumbers
  /** Make numbers for a line, or print the ones it has again. */
  onStickers: (lineId: string, again: boolean) => void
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
  numbers,
  onStickers,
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
        const scanned = serialsIn(serials[l.id] ?? '').serials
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
                    {l.sku ? (
                      <>
                        <span className="font-mono">{l.sku}</span>
                        {' · '}
                      </>
                    ) : null}
                    {copy.outstanding(left)}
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
              <ReceiveLineSerials
                name={variantLabel(l)}
                accepted={accepted}
                scanned={scanned.length}
                made={numbers.madeOf(l.id, scanned)}
                numbering={numbers.numberingOf(l.id)}
                onScan={() => onAddSerials(l.id)}
                onMake={() => onStickers(l.id, false)}
                onPrint={() => onStickers(l.id, true)}
              />
            ) : (
              <p className="text-caption text-muted-foreground">{words.notNeeded}</p>
            )}
          </li>
        )
      })}
    </ul>
  )
}
