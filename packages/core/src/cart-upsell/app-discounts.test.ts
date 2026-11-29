/** SOURCE OF TRUTH: tests for the Cart drawer Discounts builder's mapping — WHAT: each trigger and reward becomes the right discount engine input, the engine accepts it, and a stored row reads back as the same form / WHY: the builder's words must price exactly what the merchant picked */
import { describe, expect, it } from 'vitest'
import { DiscountInputSchema } from '../discounts/schemas'
import {
  type AppDiscountForm,
  AppDiscountFormSchema,
  appDiscountForm,
  toAppDiscountInput,
} from './app-discounts'

const P = '11111111-1111-4111-8111-111111111111'
const NONE = { products: false, order: false, shipping: false }

const roundTrip = (form: AppDiscountForm) => {
  const input = DiscountInputSchema.parse(toAppDiscountInput(form, NONE, 'active'))
  return {
    input,
    back: appDiscountForm({
      ...input,
      code: input.code ?? null,
      minSubtotalPaise: input.minSubtotalPaise ?? null,
      minQuantity: input.minQuantity ?? null,
      type: input.type ?? 'order',
    }),
  }
}

describe('toAppDiscountInput', () => {
  it('cart total + percent is an automatic order discount with a minimum', () => {
    const form = AppDiscountFormSchema.parse({
      title: '10% over 999',
      triggers: [{ kind: 'cartTotal', paise: 99_900 }],
      reward: { kind: 'percent', value: 1000 },
    })
    const { input, back } = roundTrip(form)
    expect(input).toMatchObject({
      type: 'order',
      kind: 'automatic',
      method: 'percent',
      value: 1000,
      minSubtotalPaise: 99_900,
    })
    expect(back).toEqual(form)
  })

  it('products + fixed is a product discount on those products, with a code', () => {
    const form = AppDiscountFormSchema.parse({
      title: 'Pad deal',
      code: 'PAD50',
      triggers: [
        { kind: 'products', ids: [P] },
        { kind: 'cartQuantity', quantity: 2 },
      ],
      reward: { kind: 'fixed', paise: 5000 },
    })
    const { input, back } = roundTrip(form)
    expect(input).toMatchObject({
      type: 'products',
      kind: 'code',
      appliesTo: 'products',
      appliesToIds: [P],
      minQuantity: 2,
    })
    expect(back).toEqual(form)
  })

  it('free gift and free shipping take a goal trigger only', () => {
    const gift = AppDiscountFormSchema.parse({
      title: 'Gift',
      triggers: [{ kind: 'cartTotal', paise: 200_000 }],
      reward: { kind: 'gift', productId: P },
    })
    expect(roundTrip(gift).input).toMatchObject({
      type: 'gift',
      appliesTo: 'products',
      appliesToIds: [P],
      value: 10_000,
    })
    expect(roundTrip(gift).back).toEqual(gift)
    const bad = AppDiscountFormSchema.safeParse({
      title: 'Ship',
      triggers: [{ kind: 'collections', ids: [P] }],
      reward: { kind: 'freeShipping' },
    })
    expect(bad.success).toBe(false)
  })

  it('refuses two goal triggers', () => {
    const bad = AppDiscountFormSchema.safeParse({
      title: 'x',
      triggers: [
        { kind: 'cartTotal', paise: 100 },
        { kind: 'cartQuantity', quantity: 2 },
      ],
      reward: { kind: 'percent', value: 100 },
    })
    expect(bad.success).toBe(false)
  })
})
