/** SOURCE OF TRUTH: taking payment for a draft from the app
 * WHAT:  Reading where a draft stands before and after each call: is it still a draft, when was its
 *        payment link last emailed, did it become an order.
 * WHY:   Sending a link twice emails the customer twice and an order is real stock and messages, so
 *        a quick second tap, or a retry after an answer that never came, reads first.
 * WHERE: hooks/use-take-payment.ts.
 */
import { orderRef } from '@commerce/core/draft-number'
import { api } from './api'
import type { DraftDetail } from './draft-types'
import { serverDate } from './server-date'

/** What the customer still pays: the total less the store credit put on the draft. */
export const dueOf = (d: Pick<DraftDetail, 'totalPaise' | 'storeCreditPaise'>): number =>
  Math.max(0, d.totalPaise - (d.storeCreditPaise ?? 0))

/** When the payment link was last emailed, in ms; null when it never was. */
export async function linkSentAt(d: DraftDetail): Promise<number | null> {
  const { items } = await api.orders.listDrafts({ search: orderRef(d), perPage: 10 })
  const at = items.find((i) => i.id === d.id)?.invoiceSentAt
  return at ? serverDate(at).getTime() : null
}

/** The order a draft became (it keeps its id); null while it is still a draft. */
export const orderOf = (id: string) => api.orders.get({ id })

const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms))

/** Asks up to three times, a little apart, until the answer is there; null when it never is. */
export async function lookFor<T>(read: () => Promise<T | null>, gapMs = 2000): Promise<T | null> {
  for (let i = 0; i < 3; i++) {
    if (i > 0) await wait(gapMs)
    const found = await read().catch(() => null)
    if (found !== null) return found
  }
  return null
}
