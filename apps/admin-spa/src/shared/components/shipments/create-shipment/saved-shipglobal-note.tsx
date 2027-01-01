'use client'

import type { CourierErrorDetail } from '@commerce/shipping-shipglobal/client'
import { InfoIcon } from '@commerce/ui/icons'
import { Alert } from '@commerce/ui/shadcn/alert'
import { toast } from 'sonner'
import { createShipmentContent } from '@/data/create-shipment'
import { shipglobalBookingContent } from '@/data/shipglobal'
import { useCopy } from '@/hooks/use-copy'
import { errorText } from '@/lib/api-errors'
import type { ShipmentDraft } from './flow-state'
import { toastHeldOrder } from './held-order-toast'

type SavedShipglobalNoteProps = {
  draft: ShipmentDraft
  /** The parcel on screen; null when the order ships whole. */
  parcelId: string | null
}

type BookingCopy = typeof shipglobalBookingContent

/** The refusal's sentence in the member's language; null when it is not one of ShipGlobal's. */
export function shipglobalRefusal(err: unknown, copy: BookingCopy): string | null {
  const detail = (err as { data?: CourierErrorDetail } | null)?.data
  switch (detail?.code) {
    case 'saved_order':
      return copy.steps[detail.step](detail.number) + copy.said(detail.said ?? '')
    case 'order_exists':
      return (
        (detail.replaced
          ? copy.orderExistsAfterCancel(detail.invoice, detail.replaced)
          : copy.orderExists(detail.invoice)) + copy.said(detail.said)
      )
    case 'no_number':
      return (
        copy.noNumber(detail.invoice, detail.orderId ?? '') +
        copy.said(detail.said ?? '') +
        copy.forSupport(detail.fields)
      )
    case 'maybe_saved':
      return copy.maybeSaved(detail.invoice)
    default:
      return null
  }
}

/** ShipGlobal's sentences say what to do next, so they stay up long enough to read twice. */
const READ_MS = 45_000

/**
 * Toasts why a booking failed: ShipGlobal's halfway steps in words; an order left in the
 * courier's panel says so, with a button to it (held-order-toast.ts); else the error's own.
 */
export function useBookingErrorToast(): (err: unknown) => void {
  const copy = useCopy(shipglobalBookingContent)
  const heldCopy = useCopy(createShipmentContent.heldOrder)
  return (err) => {
    const refusal = shipglobalRefusal(err, copy)
    if (refusal) toast.error(refusal, { duration: READ_MS, closeButton: true })
    else if (!toastHeldOrder(err, errorText(err, String(err)), heldCopy)) {
      toast.error(errorText(err, String(err)))
    }
  }
}

/** ShipGlobal saved this parcel's order on an earlier try: what booking again will do. */
export default function SavedShipglobalNote({ draft, parcelId }: SavedShipglobalNoteProps) {
  // Hooks
  const copy = useCopy(shipglobalBookingContent).note

  // Derived values
  const saved = draft.savedOrders?.find(
    (s) =>
      s.provider === 'shipglobal' &&
      (parcelId === null || s.fulfillmentOrderId === null || s.fulfillmentOrderId === parcelId),
  )

  // Early returns
  if (!saved) return null

  // Render logic
  const body =
    saved.payment === 'unpaid'
      ? copy.unpaid(saved.number)
      : saved.payment === 'asked'
        ? copy.asked(saved.number)
        : copy.unclear

  return (
    <Alert className="flex flex-col gap-3 p-4 text-body">
      <p className="flex items-center gap-2 font-medium text-ink-strong">
        <InfoIcon aria-hidden="true" className="size-4 shrink-0" />
        {copy.title(saved.number)}
      </p>
      <p className="text-body text-muted-foreground">{body}</p>
    </Alert>
  )
}
