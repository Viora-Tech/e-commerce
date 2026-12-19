import { returnReasonLabel } from '@commerce/core/return-reasons'
import type { returnsCopy } from '@/data/returns'
import type { Tone } from './order-status'
import type { ReturnDetail, ReturnListItem } from './return-types'

type Copy = typeof returnsCopy

export const RETURN_TONE: Record<ReturnListItem['status'], Tone> = {
  requested: 'warn',
  approved: 'info',
  rejected: 'idle',
  in_transit: 'info',
  received: 'warn',
  resolved: 'ok',
  cancelled: 'idle',
}

/** Why it comes back, in the member's language; a store's own reason stays as it was written. */
export function reasonWords(r: Pick<ReturnListItem, 'kind' | 'reason'>, copy: Copy): string | null {
  if (r.kind === 'rto') return copy.rtoReason
  return r.reason ? returnReasonLabel(r.reason, copy.reasons, copy.problems) : null
}

/** Who sent it; an email or phone stands in when there is no name. */
export function returnPerson(r: ReturnDetail): string | null {
  const { order } = r
  return order.customerName || order.address?.name || order.email || order.phone
}

/** "M", or the product's name when it has a single variant. */
export function variantWords(variant: string | null | undefined, product: string | null): string {
  return variant && variant !== 'Default' ? variant : (product ?? '')
}
