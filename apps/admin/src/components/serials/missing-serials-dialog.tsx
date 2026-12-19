'use client'

import { Button } from '@commerce/ui/shadcn/button'
import { Dialog, DialogDescription, DialogTitle } from '@commerce/ui/shadcn/dialog'
import { Skeleton } from '@commerce/ui/shadcn/skeleton'
import { useRef } from 'react'
import DialogContent from '@/components/layout/dialog-content'
import DialogHeader from '@/components/layout/dialog-header'
import EmptyState from '@/components/layout/empty-state'
import LoadFailed from '@/components/states/load-failed'
import { serialAddContent } from '@/data/serials'
import { useCopy } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import TrackedProductRow, { type TrackedVariant } from './tracked-product-row'

type MissingSerialsDialogProps = {
  onClose: () => void
  /** Add serials for this product; left out for a member who may not change inventory. */
  onAdd?: ((product: TrackedVariant) => void) | undefined
}

/** The products with units in stock that were never scanned, each with its own Add button. */
export default function MissingSerialsDialog({ onClose, onAdd }: MissingSerialsDialogProps) {
  // Hooks
  const copy = useCopy(serialAddContent)
  const { data, failed, retry } = useLoad(() => api.serials.listProducts({ missingOnly: true }))
  const adding = useRef(false)

  // Event handlers
  /** Add serials opens as this closes: focus must stay in its box, or a scanner types into nothing. */
  const handleAdd = (product: TrackedVariant) => {
    adding.current = true
    onAdd?.(product)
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
          <ul className="flex flex-col divide-y divide-border">
            {data.map((p) => (
              <li key={p.variantId} className="flex min-w-0 items-center gap-3 py-2.5">
                <TrackedProductRow
                  product={p}
                  note={`${copy.missing(p.missing)} · ${copy.missingList.of(p.inStock, p.onHand)}`}
                />
                {onAdd ? (
                  <Button
                    variant="outline"
                    size="sm"
                    aria-label={`${copy.missingList.add}: ${p.title}`}
                    onClick={() => handleAdd(p)}
                  >
                    {copy.missingList.add}
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  )
}
