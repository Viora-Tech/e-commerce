import { toast } from 'sonner'
import { createShipmentContent } from '@/data/create-shipment'

/** Delhivery One's list of parcels waiting for a pickup, where "Add to pickup" books one. */
export const DELHIVERY_READY_TO_SHIP = 'https://one.delhivery.com/v2/orders/forward/ready-to-ship'

/**
 * Delhivery's public pickup API refuses while its prepaid wallet is under ₹500; its own Delhivery
 * One site books the same pickup anyway (checked 30 Dec 2026). The adapter words that refusal
 * (shipping-delhivery label-pickup.ts); this spots it so the toast can open Delhivery One.
 */
export function isDelhiveryWalletRefusal(message: string): boolean {
  return /Delhivery wallet/i.test(message) && /Delhivery One/i.test(message)
}

/** A pickup refusal as a toast; Delhivery's wallet one carries a button to Delhivery One. */
export function toastPickupRefusal(message: string) {
  if (!isDelhiveryWalletRefusal(message)) {
    toast.error(message)
    return
  }
  toast.error(message, {
    duration: 20_000,
    action: {
      label: createShipmentContent.pickupDrawer.openDelhiveryOne,
      onClick: () => window.open(DELHIVERY_READY_TO_SHIP, '_blank', 'noopener,noreferrer'),
    },
  })
}
