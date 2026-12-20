'use client'

import { Printer } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { Dialog, DialogDescription, DialogTitle } from '@commerce/ui/shadcn/dialog'
import { Skeleton } from '@commerce/ui/shadcn/skeleton'
import { useRef } from 'react'
import DialogContent from '@/components/layout/dialog-content'
import DialogFooter from '@/components/layout/dialog-footer'
import DialogHeader from '@/components/layout/dialog-header'
import EmptyState from '@/components/layout/empty-state'
import LoadFailed from '@/components/states/load-failed'
import { serialStickersContent } from '@/data/serial-stickers'
import { serialAddContent } from '@/data/serials'
import { useCopy } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import TrackedProductRow, { type TrackedVariant } from './tracked-product-row'

type MissingSerialsDialogProps = {
  onClose: () => void
  /** Add serials for this product; left out for a member who may not change inventory. */
  onAdd?: ((product: TrackedVariant) => void) | undefined
  /** Make our own numbers for this product; left out likewise. */
  onMake?: ((product: TrackedVariant) => void) | undefined
}

/** The products with units in stock that have no serial, each with its next step. */
export default function MissingSerialsDialog({
  onClose,
  onAdd,
  onMake,
}: MissingSerialsDialogProps) {
  // Hooks
  const copy = useCopy(serialAddContent)
  const stickers = useCopy(serialStickersContent)
  const { data, failed, retry } = useLoad(() => api.serials.listProducts({ missingOnly: true }))
  const adding = useRef(false)

  // Event handlers
  /** The next dialog opens as this closes: focus must stay in its box, or a scanner types into nothing. */
  const handleNext = (open: () => void) => {
    adding.current = true
    open()
  }

  // Render logic
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent finalFocus={() => !adding.current}>
        <DialogHeader>
          <DialogTitle>{copy.missingList.title}</DialogTitle>
          <DialogDescription>{copy.missingList.body}</DialogDescription>
        </DialogHeader>
        {failed ? (
          <LoadFailed failed={failed} onRetry={retry} size="inline" />
        ) : !data ? (
          <div className="flex flex-col gap-3" aria-busy="true">
            <Skeleton className="h-11 w-full" />
            <Skeleton className="h-11 w-full" />
          </div>
        ) : data.length === 0 ? (
          <EmptyState variant="plain" body={copy.missingList.none} />
        ) : (
          <ul className="flex flex-col gap-3">
            {data.map((p) => (
              <li
                key={p.variantId}
                className="flex min-w-0 flex-wrap items-center gap-3 rounded-lg border border-border p-3"
              >
                <span className="flex min-w-0 flex-[1_1_14rem] items-center gap-3">
                  <TrackedProductRow
                    product={p}
                    note={(p.numbering === 'made' ? copy.missingList.ofMade : copy.missingList.of)(
                      p.inStock,
                      p.onHand,
                    )}
                  />
                </span>
                {/* Not known yet whether the boxes carry a serial: both ways stay open. */}
                {onAdd && p.numbering !== 'made' ? (
                  <Button
                    variant="outline"
                    size="sm"
                    aria-label={`${copy.missingList.add}: ${p.title}`}
                    onClick={() => handleNext(() => onAdd(p))}
                  >
                    {copy.missingList.add}
                  </Button>
                ) : null}
                {onMake && p.numbering !== 'scanned' ? (
                  <Button
                    variant="outline"
                    size="sm"
                    aria-label={`${stickers.open}: ${p.title}`}
                    onClick={() => handleNext(() => onMake(p))}
                  >
                    <Printer data-icon="inline-start" aria-hidden="true" />
                    {stickers.open}
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        <DialogFooter>
          <Button onClick={onClose}>{copy.missingList.done}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
