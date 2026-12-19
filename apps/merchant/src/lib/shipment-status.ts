/** SOURCE OF TRUTH: a parcel's one status chip on the Shipments page: what the store should know
 *  first (a failed delivery, no scan for a week, no pickup yet), else where the parcel is. Pure. */
import { STUCK_DAYS } from '@commerce/core/shipment-lost-state'
import type { shipmentsCopy } from '@/data/shipments'
import type { Tone } from './order-status'

type ShipmentStatusKey = keyof typeof shipmentsCopy.status

type ShipmentLike = {
  status: string
  ndrStatus: string | null
  pickupId: string | null
  daysWithoutScan: number | null
}

const PLAIN: Record<string, { key: ShipmentStatusKey; tone: Tone }> = {
  picked_up: { key: 'picked_up', tone: 'info' },
  in_transit: { key: 'in_transit', tone: 'info' },
  out_for_delivery: { key: 'out_for_delivery', tone: 'info' },
  delivered: { key: 'delivered', tone: 'ok' },
  rto: { key: 'rto', tone: 'idle' },
  cancelled: { key: 'cancelled', tone: 'idle' },
  lost: { key: 'lost', tone: 'bad' },
}

export function shipmentChip(s: ShipmentLike): {
  key: ShipmentStatusKey
  tone: Tone
  /** Days without a scan, for `stuck`. */
  days: number
} {
  const days = s.daysWithoutScan ?? 0
  if (s.status === 'created')
    return s.pickupId
      ? { key: 'pickupBooked', tone: 'info', days }
      : { key: 'needsPickup', tone: 'warn', days }
  // `daysWithoutScan` is set only while the courier has the parcel.
  const moving = s.daysWithoutScan !== null
  if (moving && s.ndrStatus === 'pending') return { key: 'failed', tone: 'bad', days }
  if (moving && days >= STUCK_DAYS) return { key: 'stuck', tone: 'warn', days }
  return { ...(PLAIN[s.status] ?? { key: 'created', tone: 'idle' }), days }
}
