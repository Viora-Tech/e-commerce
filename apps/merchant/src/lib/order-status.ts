import type { ordersCopy } from '@/data/orders'

/** The dot colour next to a status word (Figma P2/P3): green done, amber waiting, grey quiet. */
export type Tone = 'ok' | 'warn' | 'idle' | 'bad'

export type StatusKey = keyof typeof ordersCopy.status

export type StatusChip = { key: StatusKey; tone: Tone }

type OrderLike = {
  status: string
  paymentStatus: string
  fulfillmentStatus: string
  paymentMethod?: string | null
}

const PAYMENT: Record<string, StatusChip> = {
  paid: { key: 'paid', tone: 'ok' },
  authorized: { key: 'authorized', tone: 'ok' },
  partially_paid: { key: 'partiallyPaid', tone: 'warn' },
  partially_refunded: { key: 'partiallyRefunded', tone: 'idle' },
  refunded: { key: 'refunded', tone: 'idle' },
  refund_needed: { key: 'refundNeeded', tone: 'bad' },
}

const FULFILMENT: Record<string, StatusChip> = {
  unfulfilled: { key: 'notShipped', tone: 'warn' },
  partially_fulfilled: { key: 'partlyShipped', tone: 'warn' },
  fulfilled: { key: 'shipped', tone: 'idle' },
  shipped: { key: 'shipped', tone: 'idle' },
  partially_delivered: { key: 'delivered', tone: 'idle' },
  delivered: { key: 'delivered', tone: 'ok' },
  returned: { key: 'returned', tone: 'idle' },
}

export function isCod(o: Pick<OrderLike, 'paymentMethod'>): boolean {
  return o.paymentMethod === 'cod'
}

/** How the money stands: paid, COD to confirm, unpaid... */
export function paymentChip(o: OrderLike): StatusChip {
  if (o.status === 'cancelled') return { key: 'cancelled', tone: 'idle' }
  const known = PAYMENT[o.paymentStatus]
  if (known) return known
  return isCod(o) ? { key: 'codConfirm', tone: 'warn' } : { key: 'unpaid', tone: 'warn' }
}

/** Where the parcel is. */
export function fulfilmentChip(o: OrderLike): StatusChip {
  return FULFILMENT[o.fulfillmentStatus] ?? { key: 'notShipped', tone: 'warn' }
}

/** The one word a list row shows: the parcel once it moved, else the money. */
export function rowChip(o: OrderLike): StatusChip {
  if (o.status === 'cancelled') return { key: 'cancelled', tone: 'idle' }
  const parcel = fulfilmentChip(o)
  return o.fulfillmentStatus === 'unfulfilled' || o.fulfillmentStatus === 'partially_fulfilled'
    ? paymentChip(o)
    : parcel
}
