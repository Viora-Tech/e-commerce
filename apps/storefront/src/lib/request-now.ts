import { formatPaise } from '@commerce/blocks'
import type { ShopperRequest } from '@commerce/core'
import { aftercareContent } from '@/data/aftercare'

type Now = { title: string; body: string }

const now = aftercareContent.now
const said = ([title, body]: readonly [string, string]): Now => ({ title, body })

/** Where an exchange or claim stands, as one line and one sentence. `date` writes a day. */
export function requestNow(r: ShopperRequest, date: (d: Date) => string): Now {
  if (r.status === 'cancelled') return said(now.cancelled)
  if (r.status === 'rejected') {
    return {
      title: aftercareContent.status.declinedTitle[r.kind],
      body: r.declined ? aftercareContent.status.reason(r.declined) : '',
    }
  }
  if (r.offer) return said(now.offer)
  if (r.status === 'requested') return said(now.requested)
  if (r.feeDue) {
    return { title: now.payment(formatPaise(r.feePaise)), body: aftercareContent.status.feeNote }
  }
  if (r.newOrder) return said(r.newOrder.sentAt ? now.newSent : now.newItem)
  const { resolution } = r
  if (resolution === 'refund' || resolution === 'store_credit') {
    const amount = formatPaise(r.refundAmountPaise ?? 0)
    return {
      title: resolution === 'refund' ? now.refunded(amount) : now.credited(amount),
      body: '',
    }
  }
  if (r.sentBack) return said(resolution === 'repair' ? now.repaired : now.sentBack)
  if (resolution === 'repair') return said(now.repair)
  if (r.status === 'resolved') return said(now.done)
  if (r.status === 'received') {
    if (r.testResult) return said(r.testResult === 'fault' ? now.fault : now.tested)
    return said(now.received)
  }
  if (r.status === 'in_transit') {
    const wanted = r.kind === 'exchange' ? r.item?.wanted : null
    return {
      title: now.inTransit[0],
      body: wanted && r.heldUntil ? now.kept(wanted, date(r.heldUntil)) : '',
    }
  }
  return said(r.pickup.method === 'customer' ? now.self : now.approved)
}
