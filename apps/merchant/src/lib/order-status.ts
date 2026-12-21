import type { ordersCopy } from '@/data/orders'

/** A status chip's colour (Figma V2): green done, amber waiting, blue on its way, grey quiet. */
export type Tone = 'ok' | 'warn' | 'idle' | 'bad' | 'info'

export type StatusKey = keyof typeof ordersCopy.status

export type StatusChip = { key: StatusKey; tone: Tone }

type OrderLike = {
  status: string
  paymentStatus: string
  fulfillmentStatus: string
  paymentMethod?: string | null
  onHold?: boolean | null
  isTest?: boolean | null
  /** COD & RTO app: the customer has not said yes to this COD order yet. */
  toConfirm?: boolean
  /** The latest parcel's status, and whether its label is there to print. */
  deliveryStatus?: string | null
  labelLive?: boolean | null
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
  fulfilled: { key: 'shipped', tone: 'info' },
  shipped: { key: 'shipped', tone: 'info' },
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
  if (!isCod(o)) return { key: 'unpaid', tone: 'warn' }
  return o.toConfirm ? { key: 'codConfirm', tone: 'warn' } : { key: 'cod', tone: 'idle' }
}

/** Where the parcel is. */
export function fulfilmentChip(o: OrderLike): StatusChip {
  // Booked, label made, still here: the next thing to do is to stick it on.
  if (o.deliveryStatus === 'created' && o.labelLive) return { key: 'labelReady', tone: 'info' }
  return FULFILMENT[o.fulfillmentStatus] ?? { key: 'notShipped', tone: 'warn' }
}

/** The chips of a list row: the money, then the parcel; a cancelled order says only that. */
export function rowChips(o: OrderLike): StatusChip[] {
  const main: StatusChip[] =
    o.status === 'cancelled' ? [paymentChip(o)] : [paymentChip(o), fulfilmentChip(o)]
  if (o.onHold && o.status !== 'cancelled') main.push({ key: 'onHold', tone: 'warn' })
  if (o.isTest) main.push({ key: 'test', tone: 'idle' })
  return main
}

/** The words on the order page's hero card: ready to ship, or what stands in the way. */
export function heroStatus(o: OrderLike): StatusKey | 'readyToShip' {
  if (o.status === 'cancelled') return 'cancelled'
  if (o.fulfillmentStatus !== 'unfulfilled') return fulfilmentChip(o).key
  if (o.onHold) return 'onHold'
  const settled = o.paymentStatus === 'paid' || o.paymentStatus === 'authorized' || isCod(o)
  return settled ? 'readyToShip' : paymentChip(o).key
}

const METHODS = ['upi', 'card', 'netbanking', 'wallet'] as const

export type PayMethod = (typeof METHODS)[number]

/** The COD & RTO app still waits for the customer's yes ("unconfirmed": no answer in time). */
export function waitsForYes(codVerification: string | null | undefined): boolean {
  return codVerification === 'pending' || codVerification === 'unconfirmed'
}

type PaymentLike = { status: string; methodDetail: unknown }

/** How the money came in when the gateway said so ("Paid · UPI"); null when it did not. */
export function paidWith(payments: PaymentLike[]): PayMethod | null {
  for (const p of payments) {
    const kind = (p.methodDetail as { kind?: unknown } | null)?.kind
    const known = METHODS.find((m) => m === kind)
    if (p.status === 'captured' && known) return known
  }
  return null
}
