import type { newOrderCopy } from '@/data/new-order'
import type { DeliveryCharge } from './draft-delivery'
import type { ShippingRate } from './draft-types'
import { fill } from './fill'
import { money } from './format'

type Copy = (typeof newOrderCopy)['delivery']

export const charge = (paise: number, copy: Copy): string =>
  paise === 0 ? copy.free : money(paise)

/** "2 to 4 days", "1 day"; nothing when the rate names no days. */
export function rateDays(
  rate: Pick<ShippingRate, 'minTransitDays' | 'maxTransitDays'>,
  copy: Copy,
): string | undefined {
  const max = rate.maxTransitDays
  if (!max) return undefined
  const min = rate.minTransitDays
  if (min && min !== max) return fill(copy.days, { min, max })
  return max === 1 ? copy.dayOne : fill(copy.dayMany, { n: max })
}

/** The delivery row: what it is, and the quiet line under it. */
export function deliveryWords(d: DeliveryCharge, copy: Copy): { title: string; body?: string } {
  switch (d.state) {
    case 'notNeeded':
      return { title: copy.notNeeded }
    case 'waiting':
      return { title: copy.title, body: copy.waiting }
    case 'loading':
      return { title: copy.title, body: copy.loading }
    case 'failed':
      return { title: copy.failed, body: copy.failedBody }
    case 'ask':
      return { title: copy.ask, body: copy.askBody }
    default: {
      if (!d.name) return { title: copy.title, body: d.paise === 0 ? copy.noCharge : copy.typed }
      const body = d.option ? rateDays(d.option, copy) : undefined
      return body ? { title: d.name, body } : { title: d.name }
    }
  }
}
