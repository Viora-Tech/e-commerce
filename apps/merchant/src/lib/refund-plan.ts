/** SOURCE OF TRUTH: the app's refund sums
 * WHAT:  What can go back on an order, what the ticked items are worth, and what a try with no
 *        clear answer turned into.
 * WHY:   The server takes a payment and an amount, not items; it must never be sent too much, and
 *        never twice.
 * WHERE: app/refund/[id].tsx, hooks/use-refund.ts and the order's "…" menu.
 */
import type { PayMethod } from './order-status'
import { paidWith } from './order-status'
import { gatewayName } from './return-steps'
import { serverDate } from './server-date'

type PaymentFacts = {
  id: string
  provider: string
  providerPaymentId: string | null
  status: string
  amountPaise: number
  methodDetail: unknown
  createdAt: Date | string
}
type RefundFacts = { id: string; paymentId: string; amountPaise: number; status: string }

export type RefundOrder = {
  status: string
  importedFrom: string | null
  totalPaise: number
  shippingPaise: number
  paymentAdjustmentPaise: number
  customerId: string | null
  email: string | null
  phone: string | null
  payments: PaymentFacts[]
  refunds: RefundFacts[]
  lines: { id: string; quantity: number; unitPricePaise: number }[]
}

/** Money that came in and has not gone back, one entry per payment. */
export type RefundPayment = {
  id: string
  provider: string
  /** "Razorpay", "Store credit". */
  name: string
  /** UPI, card...: only when the gateway said so. */
  method: PayMethod | null
  paidPaise: number
  leftPaise: number
  at: Date
  /** The gateway knows this payment, so it can be asked to send it back. */
  known: boolean
}

/** `back`: money from a gift card or store credit, which can only return there. */
export type RefundWay = 'original' | 'store_credit' | 'manual' | 'back'

/** Paid on the order but not through a gateway: handed back by the shop, then written down. */
const OFFLINE = new Set(['cod', 'manual'])
/** The customer's own balance: the server puts it back there whatever is asked. */
const BALANCES = new Set(['gift_card', 'store_credit'])

/** The payments with something left to give back: gateway money first, then the largest. */
export function refundablePayments(o: Pick<RefundOrder, 'payments' | 'refunds'>): RefundPayment[] {
  return o.payments
    .filter((p) => p.status === 'captured' || p.status === 'refunded')
    .map((p) => {
      const back = o.refunds
        .filter((r) => r.paymentId === p.id && r.status !== 'failed')
        .reduce((sum, r) => sum + r.amountPaise, 0)
      return {
        id: p.id,
        provider: p.provider,
        name: gatewayName(p.provider),
        method: paidWith([{ status: 'captured', methodDetail: p.methodDetail }]),
        paidPaise: p.amountPaise,
        leftPaise: p.amountPaise - back,
        at: serverDate(p.createdAt),
        known: p.providerPaymentId !== null,
      }
    })
    .filter((p) => p.leftPaise > 0)
    .sort(
      (a, b) =>
        Number(BALANCES.has(a.provider)) - Number(BALANCES.has(b.provider)) ||
        b.leftPaise - a.leftPaise,
    )
}

/** Something came in and has not all gone back. */
export function canRefund(o: Pick<RefundOrder, 'status' | 'payments' | 'refunds'>): boolean {
  return o.status !== 'draft' && refundablePayments(o).length > 0
}

/**
 * Where one payment's money can go, the usual one first. `original` is the server's own answer
 * (`orders.refundOptions`): its gateway is still connected.
 */
export function refundWays(
  p: RefundPayment,
  o: Pick<RefundOrder, 'importedFrom' | 'customerId' | 'email' | 'phone'>,
  original: boolean,
): RefundWay[] {
  if (BALANCES.has(p.provider)) return ['back']
  const ways: RefundWay[] = []
  if (original && p.known && !OFFLINE.has(p.provider) && o.importedFrom === null)
    ways.push('original')
  // A store credit balance needs someone to hold it.
  if (o.customerId || o.email || o.phone) ways.push('store_credit')
  ways.push('manual')
  return ways
}

/** What the customer really paid for the goods, and for shipping and fees on top. */
export function paidParts(
  o: Pick<RefundOrder, 'totalPaise' | 'shippingPaise' | 'paymentAdjustmentPaise'>,
): { goodsPaise: number; extrasPaise: number } {
  // A fee (cash on delivery) sits on top; a saving (paid by UPI) made the goods cheaper.
  const extras = o.shippingPaise + Math.max(0, o.paymentAdjustmentPaise)
  const extrasPaise = Math.max(0, Math.min(extras, o.totalPaise))
  return { goodsPaise: Math.max(0, o.totalPaise - extrasPaise), extrasPaise }
}

/** The tick for shipping and fees, beside the order's own lines. */
export const EXTRAS = 'extras'

/**
 * What the ticked rows cost the customer: their share of the goods after every discount, as the
 * server works out a return, plus shipping when ticked. Everything ticked is the whole total.
 */
export function tickedPaise(
  o: Pick<RefundOrder, 'lines' | 'totalPaise' | 'shippingPaise' | 'paymentAdjustmentPaise'>,
  ticked: ReadonlySet<string>,
): number {
  const worth = (l: RefundOrder['lines'][number]) => l.unitPricePaise * l.quantity
  const all = o.lines.reduce((sum, l) => sum + worth(l), 0)
  const picked = o.lines.filter((l) => ticked.has(l.id)).reduce((sum, l) => sum + worth(l), 0)
  const { goodsPaise, extrasPaise } = paidParts(o)
  const goods = all > 0 ? Math.round((goodsPaise * picked) / all) : 0
  return goods + (ticked.has(EXTRAS) ? extrasPaise : 0)
}

/** The amount to send, or null when it is nothing, not a number, or more than is left. */
export function refundAmount(
  paise: number | null | undefined,
  payment: Pick<RefundPayment, 'leftPaise'> | null,
): number | null {
  if (!payment || !paise || !Number.isInteger(paise)) return null
  return paise > 0 && paise <= payment.leftPaise ? paise : null
}

/** A refund that was sent: written down before it goes, rubbed out on a clear answer. */
export type RefundMark = {
  paymentId: string
  amountPaise: number
  way: RefundWay
  /** The order's refunds before this one. */
  before: string[]
  at: number
}

/** The server may still be working on a call that timed out on the phone. */
export const SETTLE_MS = 2 * 60_000

/**
 * What became of a refund with no clear answer, from an order read at `readAt`.
 * `done`: it is on the order. `failed`: the gateway turned it down. `waiting`: too early to say.
 * `absent`: read well after, and it is not there.
 */
export function markOutcome(
  mark: RefundMark,
  refunds: RefundFacts[],
  readAt: number,
): 'done' | 'failed' | 'waiting' | 'absent' {
  const mine = refunds.filter(
    (r) =>
      !mark.before.includes(r.id) &&
      r.paymentId === mark.paymentId &&
      r.amountPaise === mark.amountPaise,
  )
  if (mine.some((r) => r.status !== 'failed')) return 'done'
  if (mine.length > 0) return 'failed'
  return readAt - mark.at < SETTLE_MS ? 'waiting' : 'absent'
}

/** A saved mark read back; one that cannot be read still counts as "something was sent". */
export function parseMark(saved: string | null): RefundMark | 'unreadable' | null {
  if (saved === null) return null
  try {
    const m = JSON.parse(saved) as Partial<RefundMark> | null
    const good =
      typeof m?.paymentId === 'string' &&
      typeof m.amountPaise === 'number' &&
      typeof m.way === 'string' &&
      typeof m.at === 'number' &&
      Array.isArray(m.before)
    return good ? (m as RefundMark) : 'unreadable'
  } catch {
    return 'unreadable'
  }
}
