import type { ApiClient } from '@commerce/api/client'
import type { discountsCopy } from '@/data/discounts'
import { fill } from './fill'
import { money } from './format'

export type DiscountItem = Awaited<ReturnType<ApiClient['discounts']['list']>>['items'][number]
type DiscountInput = Parameters<ApiClient['discounts']['create']>[0]

type Words = (typeof discountsCopy)['value']
type Valued = Pick<DiscountItem, 'method' | 'value'> &
  Partial<Pick<DiscountItem, 'type' | 'tierCount' | 'productValues'>>

/** What a discount gives in a few words: "10% off", "₹200 off", "Free shipping". */
export function discountValue(d: Valued, words: Words): string {
  if (d.tierCount) return words.tiers
  if (d.type === 'combo') return words.combo
  if (d.type === 'bxgy') return words.bxgy
  if (d.type === 'gift') return words.gift
  if (d.method === 'free_shipping') return words.shipping
  if (d.productValues && Object.keys(d.productValues).length > 0) return words.mixed
  return d.method === 'percent'
    ? fill(words.percent, { n: d.value / 100 })
    : fill(words.fixed, { amount: money(d.value) })
}

export type QuickOffer = 'five' | 'ten' | 'rupees' | 'shipping'

export const QUICK_OFFERS: Record<QuickOffer, Pick<DiscountItem, 'method' | 'value' | 'type'>> = {
  five: { type: 'order', method: 'percent', value: 500 },
  ten: { type: 'order', method: 'percent', value: 1000 },
  rupees: { type: 'order', method: 'fixed', value: 200_00 },
  shipping: { type: 'shipping', method: 'free_shipping', value: 0 },
}

/** No 0/O or 1/I/L, so a code read out on the phone is typed right. */
const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
const CODE_LENGTH = 8

/** A code nobody guesses in a day: 8 letters out of 31. */
export function quickCode(random: () => number = Math.random): string {
  let code = ''
  for (let i = 0; i < CODE_LENGTH; i++) code += LETTERS[Math.floor(random() * LETTERS.length)]
  return code
}

const DAY_MS = 24 * 60 * 60 * 1000

/** One use in total, over in 24 hours: what `discounts.create` is asked for. */
export function quickDiscount(
  offer: QuickOffer,
  code: string,
  now: Date,
): DiscountInput & { endsAt: Date } {
  return {
    ...QUICK_OFFERS[offer],
    title: code,
    kind: 'code',
    code,
    usageLimit: 1,
    endsAt: new Date(now.getTime() + DAY_MS),
    status: 'active',
  }
}
