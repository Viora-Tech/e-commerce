'use client'

import { ExternalLink } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { useState } from 'react'
import { toast } from 'sonner'
import { updatePastOrders } from '@/components/landed-cost/past-order-costs'
import PastOrdersField from '@/components/landed-cost/past-orders-field'
import ConfirmDialog from '@/components/layout/confirm-dialog'
import { inboundShipmentFormContent, pastOrderCostsContent } from '@/data/purchasing'
import { useCopy } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { routes } from '@/lib/routes'

type Outstanding = Awaited<ReturnType<typeof api.inboundShipments.outstanding>>

type MarkDeliveredDialogProps = {
  /** The shipment to mark delivered; the dialog is open while this is set. */
  shipmentId: string | null
  onClose: () => void
  onDone: () => void
}

/**
 * "Mark as delivered" (#1065), from the shipment page (its button, or Delivered in the Status
 * box) or the list's row menu: shows what is still to come in on the shipment's purchase
 * orders, then receives all of it into stock and marks the shipment delivered. A draft order
 * on it blocks this (a draft can't be received), with a link to open it.
 */
export default function MarkDeliveredDialog({
  shipmentId,
  onClose,
  onDone,
}: MarkDeliveredDialogProps) {
  // Hooks
  const { deliver: copy } = useCopy(inboundShipmentFormContent)
  const pastCopy = useCopy(pastOrderCostsContent)
  const { data, loading } = useLoad(
    async () =>
      shipmentId ? api.inboundShipments.outstanding({ id: shipmentId }).catch(() => null) : null,
    [shipmentId],
  )
  const [busy, setBusy] = useState(false)
  const [pastOrders, setPastOrders] = useState(false)

  // Event handlers
  const handleConfirm = async () => {
    if (!shipmentId) return
    setBusy(true)
    try {
      const { units, promised } = await api.inboundShipments.receive({ id: shipmentId })
      toast.success(promised > 0 ? copy.donePromised(units, promised) : copy.done(units))
      if (pastOrders) await updatePastOrders({ inboundShipmentId: shipmentId }, pastCopy)
      setPastOrders(false)
      onClose()
      onDone()
    } catch (err) {
      toast.error(errorText(err, copy.failed))
    } finally {
      setBusy(false)
    }
  }

  // Render logic
  const outstanding: Outstanding | null = loading ? null : data
  const drafts = outstanding?.drafts ?? []
  const blocked = !outstanding || drafts.length > 0 || outstanding.liveOrders === 0
  const body = !outstanding
    ? copy.loading
    : drafts.length > 0
      ? copy.drafts(drafts.map((o) => `#PO${o.number}`).join(', '), drafts.length)
      : outstanding.liveOrders === 0
        ? copy.noOrders
        : outstanding.units > 0
          ? copy.body(outstanding.units, outstanding.orders.length)
          : copy.nothing

  return (
    <ConfirmDialog
      open={shipmentId !== null}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      title={copy.title}
      body={body}
      confirmLabel={copy.confirm}
      cancelLabel={copy.cancel}
      tone="default"
      busy={busy}
      confirmDisabled={blocked}
      stopPropagation
      onConfirm={handleConfirm}
    >
      {drafts.length > 0 ? (
        <div className="flex flex-wrap gap-2">
          {drafts.map((o) => (
            <Button
              key={o.id}
              variant="outline"
              size="sm"
              nativeButton={false}
              render={
                <a
                  href={routes.stock.purchaseOrder(o.id)}
                  target="_blank"
                  rel="noopener noreferrer"
                />
              }
            >
              <ExternalLink aria-hidden="true" />
              {copy.openOrder(o.number)}
            </Button>
          ))}
        </div>
      ) : !blocked && outstanding && outstanding.units > 0 ? (
        <div className="flex flex-col gap-2">
          <ul className="flex flex-col gap-1 text-body">
            {outstanding.orders.map((o) => (
              <li key={o.id}>{copy.order(o.number, o.units)}</li>
            ))}
          </ul>
          <p className="text-caption text-muted-foreground">{copy.promisedHint}</p>
          <p className="text-caption text-muted-foreground">{copy.shortHint}</p>
          <PastOrdersField
            id="shipment-deliver-past"
            checked={pastOrders}
            onCheckedChange={setPastOrders}
          />
        </div>
      ) : null}
    </ConfirmDialog>
  )
}
