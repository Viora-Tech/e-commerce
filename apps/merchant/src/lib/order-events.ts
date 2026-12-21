/** SOURCE OF TRUTH: the order page's timeline
 * WHAT:  What happened to an order, oldest first: placed, paid, told the customer, booked, delivered.
 * WHY:   The server has no one table for it (the admin puts it together the same way).
 * WHERE: components/order-timeline-card.tsx.
 */
import type { ordersCopy } from '@/data/orders'
import { fill } from './fill'
import { money } from './format'
import { paidWith } from './order-status'
import { serverDate } from './server-date'
import type { OrderDetail } from './types'

type Copy = (typeof ordersCopy)['detail']

type OrderFacts = Pick<
  OrderDetail,
  'placedAt' | 'checkoutPaidAt' | 'fulfilledAt' | 'deliveredAt' | 'payments' | 'refunds' | 'notes'
> & {
  shipment: { createdAt: Date | string } | null
  /** Left out by an older server. */
  notifications?: OrderDetail['notifications'] | undefined
}

export type OrderEvent = {
  key: string
  at: Date
  title: string
  body?: string
  /** It did not work: a message that was not sent, a refund that failed. */
  bad?: boolean
}

/** Channel ids are the apps' own ("platform_email", "whatsapp"); one nobody knows is not named. */
function channelOf(id: string): keyof Copy['channels'] {
  if (id.includes('whatsapp')) return 'whatsapp'
  if (id.includes('sms')) return 'sms'
  return id.includes('mail') ? 'email' : 'other'
}

/** "Confirmation sent on WhatsApp"; a message the app has no name for is just "Message". */
function messageTitle(n: { template: string; channel: string; status: string }, copy: Copy) {
  const known = copy.messages as Record<string, string>
  const what = known[n.template] ?? copy.message
  const line = n.status === 'failed' ? copy.messageFailed : copy.messageSent
  return fill(line, { what, where: copy.channels[channelOf(n.channel)] }).trim()
}

export function orderEvents(o: OrderFacts, copy: Copy): OrderEvent[] {
  const captured = o.payments.filter((p) => p.status === 'captured')
  const paid = captured.reduce((sum, p) => sum + p.amountPaise, 0)
  const method = paidWith(o.payments)
  const paidTitle =
    paid === 0
      ? copy.paidEvent
      : method
        ? fill(copy.paidBy, { amount: money(paid), method: copy.methods[method] })
        : fill(copy.paidAmount, { amount: money(paid) })

  const raw: (Omit<OrderEvent, 'at'> & { at: Date | string | null })[] = [
    { key: 'placed', at: o.placedAt, title: copy.placed },
    { key: 'paid', at: o.checkoutPaidAt, title: paidTitle },
    { key: 'packed', at: o.fulfilledAt, title: copy.packed },
    { key: 'booked', at: o.shipment?.createdAt ?? null, title: copy.booked },
    { key: 'delivered', at: o.deliveredAt, title: copy.deliveredEvent },
    ...o.refunds.map((r) => ({
      key: `refund-${r.id}`,
      at: r.createdAt,
      title: fill(r.status === 'failed' ? copy.refundFailed : copy.refundEvent, {
        amount: money(r.amountPaise),
      }),
      bad: r.status === 'failed',
    })),
    // "Queued" is not out yet and "skipped" never goes: neither is something that happened.
    ...(o.notifications ?? [])
      .filter((n) => n.status === 'sent' || n.status === 'failed')
      .map((n) => ({
        key: `message-${n.id}`,
        at: n.createdAt,
        title: messageTitle(n, copy),
        bad: n.status === 'failed',
      })),
    ...o.notes.map((n) => ({
      key: n.id,
      at: n.createdAt,
      title: n.author ? `${copy.note} · ${n.author}` : copy.note,
      body: n.body,
    })),
  ]
  return raw
    .flatMap((e) => (e.at ? [{ ...e, at: serverDate(e.at) }] : []))
    .filter((e) => !Number.isNaN(e.at.getTime()))
    .sort((a, b) => a.at.getTime() - b.at.getTime())
}

/** The day checkout promised it by ("2026-12-21"), while the parcel is still to come. */
export function promisedBy(o: {
  status: string
  fulfillmentStatus: string
  shipping: unknown
}): string | null {
  if (o.status === 'cancelled') return null
  if (o.fulfillmentStatus === 'delivered' || o.fulfillmentStatus === 'returned') return null
  const route = (o.shipping as { delivery?: { promisedLatest?: unknown } | null } | null)?.delivery
  const day = route?.promisedLatest
  return typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : null
}
