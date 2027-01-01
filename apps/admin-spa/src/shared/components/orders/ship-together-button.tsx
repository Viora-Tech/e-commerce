'use client'

import { Button } from '@commerce/ui/shadcn/button'
import { useState } from 'react'
import { toast } from 'sonner'
import ConfirmDialog from '@/components/layout/confirm-dialog'
import { shipTogetherContent } from '@/data/order-cards'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import type { OrderDetail } from './order-detail-types'
import { togetherItems } from './ship-together-items'

type ShipTogetherButtonProps = {
  orderId: string
  parcels: OrderDetail['parcels']
  /** The parcels that can go as one now (`partShipping.shipTogether`). */
  parcelIds: string[]
  onDone: () => void
}

/** "Ship together": the parcels become one, so they are booked once with one label. */
export default function ShipTogetherButton({
  orderId,
  parcels,
  parcelIds,
  onDone,
}: ShipTogetherButtonProps) {
  // Hooks
  const copy = useCopy(shipTogetherContent)
  const [asking, setAsking] = useState(false)

  // Event handlers
  const handleConfirm = async () => {
    try {
      await api.shipments.joinParcels({ orderId, fulfillmentOrderIds: parcelIds })
      toast.success(copy.done)
    } catch (err) {
      toast.error(errorText(err, copy.failed))
      throw err
    } finally {
      // A refusal means the order changed meanwhile: show it as it is now.
      onDone()
    }
  }

  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setAsking(true)}>
        {copy.button}
      </Button>
      <ConfirmDialog
        open={asking}
        onOpenChange={setAsking}
        title={copy.title(parcelIds.length)}
        body={copy.body}
        confirmLabel={copy.confirm}
        tone="default"
        onConfirm={handleConfirm}
      >
        <ul className="flex flex-col gap-2 text-body text-ink-strong">
          {togetherItems(parcels, parcelIds).map((item) => (
            <li key={item.orderLineId} className="flex justify-between gap-3">
              <span className="min-w-0 wrap-anywhere">{item.name}</span>
              <span className="shrink-0 tabular-nums text-muted-foreground">
                {copy.quantity(item.quantity)}
              </span>
            </li>
          ))}
        </ul>
      </ConfirmDialog>
    </>
  )
}
