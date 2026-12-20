import type { ordersCopy } from '@/data/orders'
import type { refundCopy } from '@/data/refund'
import { fill } from './fill'
import type { RefundPayment, RefundWay } from './refund-plan'

type Copy = typeof refundCopy
type Methods = (typeof ordersCopy)['detail']['methods']

/** "UPI", or the gateway's name when it never said how they paid. */
const viaOf = (p: RefundPayment, methods: Methods) => (p.method ? methods[p.method] : p.name)

/** The chip for one way: "UPI", "Store credit", "By hand". */
export const wayLabel = (way: RefundWay, p: RefundPayment, copy: Copy, methods: Methods) =>
  fill(copy.ways[way], { via: viaOf(p, methods) })

/** What that way means, under the chips. */
export function wayHint(way: RefundWay, p: RefundPayment, copy: Copy, methods: Methods): string {
  const line = way === 'original' && !p.method ? copy.hints.originalPlain : copy.hints[way]
  return fill(line, { method: p.method ? methods[p.method] : '', gateway: p.name })
}

export type RefundReason = keyof Copy['reasons'] | 'none'

/** Saved on the order, always in English: the admin and the papers read it. */
export function reasonText(reason: RefundReason, note: string, english: Copy): string {
  if (reason === 'none') return ''
  return reason === 'other' ? note.trim() : english.reasons[reason]
}
