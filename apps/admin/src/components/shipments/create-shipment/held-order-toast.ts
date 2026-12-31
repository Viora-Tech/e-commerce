import { toast } from 'sonner'
import type { createShipmentContent } from '@/data/create-shipment'

type HeldCopy = typeof createShipmentContent.heldOrder

/** Couriers that keep a refused booking's order in their panel, and where that panel opens. */
const PANELS: Record<string, { label: string; url: string }> = {
  shipway: { label: 'Shipway', url: 'https://app.shipway.com/' },
  shiprocket: { label: 'Shiprocket', url: 'https://app.shiprocket.in/' },
  rapidshyp: { label: 'RapidShyp', url: 'https://app.rapidshyp.com/' },
}

/**
 * The courier panel a refused booking left its order in ("Send to courier panel when booking
 * fails"): the API sends `heldOrderRef` with the courier's id. Null for any other error.
 */
export function heldOrderPanel(err: unknown): { label: string; url: string } | null {
  const data = (err as { data?: { heldOrderRef?: unknown; provider?: unknown } } | null)?.data
  if (typeof data?.heldOrderRef !== 'string' || typeof data.provider !== 'string') return null
  return PANELS[data.provider] ?? null
}

/**
 * "Order sent to Shipway, book it there", the courier's reason under it, and a button to the
 * panel. False when the error left nothing in a panel, so the caller shows it as usual.
 */
export function toastHeldOrder(err: unknown, reason: string, copy: HeldCopy): boolean {
  const panel = heldOrderPanel(err)
  if (!panel) return false
  toast.error(copy.title(panel.label), {
    description: reason,
    action: {
      label: copy.open(panel.label),
      onClick: () => window.open(panel.url, '_blank', 'noopener,noreferrer'),
    },
  })
  return true
}
