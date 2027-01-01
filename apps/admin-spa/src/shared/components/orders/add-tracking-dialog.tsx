'use client'

import { Switch } from '@commerce/ui/shadcn/switch'
import { useState } from 'react'
import { toast } from 'sonner'
import FormDialog from '@/components/layout/form-dialog'
import { addTrackingContent } from '@/data/add-tracking'
import { sharedParcelContent } from '@/data/shared-parcel'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { awbClash } from '@/lib/awb-clash'
import { useRouter } from '@/lib/navigation'
import type { OrderDetail } from './order-detail-types'
import TrackingFields, {
  EMPTY_TRACKING,
  type TrackingDraft,
  trackingPayload,
} from './tracking-fields'

/** The parcel "Add tracking" writes to. */
export type AddTrackingTarget = { orderId: string; parcelId: string }

type AddTrackingDialogProps = {
  /** The parcel to add tracking to; null keeps the dialog closed. */
  target: AddTrackingTarget | null
  onClose: () => void
}

/**
 * Where "Add tracking" applies: the order's first packed parcel with no live shipment
 * (`orders.get` › `untrackedParcels`); undefined hides the action.
 */
export function addTrackingTarget(
  order: OrderDetail,
  allowed: boolean,
): AddTrackingTarget | undefined {
  const parcel = order.untrackedParcels[0]
  return allowed && parcel ? { orderId: order.id, parcelId: parcel.id } : undefined
}

/**
 * "Add tracking" (owner, 7 Dec 2026): the courier and tracking number for a parcel marked
 * fulfilled without one, with the same fields as Fulfil items and its "Notify customer" switch.
 * The shipment is added; the fulfilled date and stock stay as they are.
 */
export default function AddTrackingDialog({ target, onClose }: AddTrackingDialogProps) {
  // Hooks
  const copy = useCopy(addTrackingContent)
  const shared = useCopy(sharedParcelContent)
  const router = useRouter()
  const [tracking, setTracking] = useState<TrackingDraft>(EMPTY_TRACKING)
  const [notify, setNotify] = useState(true)

  // Helpers
  const reset = () => {
    setTracking(EMPTY_TRACKING)
    setNotify(true)
  }

  // Event handlers
  const handleOpenChange = (open: boolean) => {
    if (open) return
    reset()
    onClose()
  }

  const handleSubmit = async () => {
    if (!target) return
    const { trackingNumber, ...rest } = trackingPayload(tracking)
    if (!trackingNumber) return
    try {
      await api.orders.addTracking({
        orderId: target.orderId,
        fulfillmentOrderId: target.parcelId,
        trackingNumber,
        ...rest,
        notifyCustomer: notify,
      })
      toast.success(copy.done)
      reset()
      onClose()
      router.refresh()
    } catch (err) {
      const clash = awbClash(err)
      toast.error(
        clash
          ? shared.awbOnOther(clash.waybill, clash.orderNumber, clash.live)
          : errorText(err, copy.failed),
      )
      throw err
    }
  }

  // Render logic
  const typed = tracking.trackingNumber.trim().length > 0

  return (
    <FormDialog
      open={target !== null}
      onOpenChange={handleOpenChange}
      title={copy.title}
      description={copy.body}
      cancelLabel={copy.cancel}
      submitLabel={copy.confirm}
      submitDisabled={!typed}
      dirty={typed}
      onSubmit={handleSubmit}
    >
      <TrackingFields
        value={tracking}
        onChange={setTracking}
        placeholder={copy.trackingPlaceholder}
      />
      <div className="flex items-start gap-3">
        <Switch id="add-tracking-notify" checked={notify} onCheckedChange={setNotify} />
        <span className="flex flex-col">
          <label htmlFor="add-tracking-notify" className="text-body font-medium text-foreground">
            {copy.notify}
          </label>
          <span className="text-caption text-muted-foreground">{copy.notifyHint}</span>
        </span>
      </div>
    </FormDialog>
  )
}
