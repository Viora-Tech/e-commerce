import { toast } from 'sonner'
import type { createShipmentContent } from '@/data/create-shipment'

/** Delhivery One's list of parcels waiting for a pickup, where "Add to pickup" books one. */
export const DELHIVERY_READY_TO_SHIP = 'https://one.delhivery.com/v2/orders/forward/ready-to-ship'

type PickupCopy = typeof createShipmentContent.pickupDrawer

/**
 * Delhivery's public pickup API refuses while its prepaid wallet is under ₹500; its own Delhivery
 * One site books the same pickup anyway (checked 30 Dec 2026). The adapter words that refusal
 * (shipping-delhivery label-pickup.ts); this spots it so the toast can open Delhivery One.
 */
export function isDelhiveryWalletRefusal(message: string): boolean {
  return /Delhivery wallet/i.test(message) && /Delhivery One/i.test(message)
}

/**
 * The balance and minimum in a wallet refusal, as the adapter wrote them: "The wallet has ₹81.32.
 * Delhivery needs ₹500" (31 Dec 2026), or the older "wallet has ₹81.32, under the ₹500" stored
 * on pickups refused before. Null when either is missing.
 */
export function walletAmounts(message: string): { balance: string; minimum: string } | null {
  const balance = /wallet has (₹-?[\d.,]+?)[.,]?(?:\s|$)/i.exec(message)?.[1]
  const minimum = /(?:needs|under the) (₹[\d.,]+?)[.,]?(?:\s|$)/i.exec(message)?.[1]
  return balance && minimum ? { balance, minimum } : null
}

/**
 * A pickup refusal as a toast. Delhivery's wallet one is shown in the member's language: a short
 * title, what to do under it, and a button to Delhivery One; it stays until closed.
 */
export function toastPickupRefusal(message: string, copy: PickupCopy) {
  if (!isDelhiveryWalletRefusal(message)) {
    toast.error(message)
    return
  }
  const amounts = walletAmounts(message)
  toast.error(amounts ? copy.walletLowTitle : message, {
    ...(amounts ? { description: copy.walletLowText(amounts.balance, amounts.minimum) } : {}),
    action: {
      label: copy.openDelhiveryOne,
      onClick: () => window.open(DELHIVERY_READY_TO_SHIP, '_blank', 'noopener,noreferrer'),
    },
  })
}
