/** SOURCE OF TRUTH: discount on automatic upsells tests. WHAT the discount exists only in automatic mode with a discount and products, saves as a valid automatic buy X get Y, takes off exactly what the card says (the evaluator agrees), never more than the price, and marks only covered cards. WHY "Add for ₹X less" must be what checkout takes off. No database. */
import type { DrawerUpsell } from '@commerce/blocks/cart-upsell'
import { describe, expect, it } from 'vitest'
import { evaluateDiscount } from '../discounts/evaluate'
import { DiscountInputSchema } from '../discounts/schemas'
import { autoUpsellDiscountInput, upsellOffPaise, withAutoOffer } from './auto-upsell-offer'
import { inputRule } from './rewards'
import { defaultCartDrawerConfig } from './schemas'

const MOUSE = '00000000-0000-4000-8000-0000000000b1'
const PAD = '00000000-0000-4000-8000-0000000000c1'
const CABLE = '00000000-0000-4000-8000-0000000000d1'

const base = defaultCartDrawerConfig().upsells
const percent = { ...base, autoDiscount: { method: 'percent' as const, value: 1000 } }

const card = (productId: string, pricePaise: number): DrawerUpsell => ({
  productId,
  handle: productId,
  title: productId,
  imageUrl: null,
  compareAtPaise: null,
  variants: [{ id: `v-${productId}`, title: 'Default', pricePaise, available: true }],
})

describe('autoUpsellDiscountInput', () => {
  it('is none outside automatic mode, without a discount or without products', () => {
    expect(autoUpsellDiscountInput(base, [PAD])).toBeNull()
    expect(autoUpsellDiscountInput({ ...percent, mode: 'manual' }, [PAD])).toBeNull()
    expect(autoUpsellDiscountInput(percent, [])).toBeNull()
  })

  it('saves as a valid automatic buy X get Y over the products, each once', () => {
    const input = autoUpsellDiscountInput(percent, [PAD, CABLE, PAD])
    expect(DiscountInputSchema.safeParse(input).success).toBe(true)
    expect(input?.kind).toBe('automatic')
    expect(input?.bxgy?.buys.appliesTo).toBe('all')
    expect(input?.bxgy?.gets.ids).toEqual([PAD, CABLE])
  })

  it('buys from the upsell trigger when it has one', () => {
    const input = autoUpsellDiscountInput(
      { ...percent, trigger: 'products', triggerIds: [MOUSE] },
      [PAD],
    )
    expect(input?.bxgy?.buys).toMatchObject({ appliesTo: 'products', ids: [MOUSE] })
    expect(DiscountInputSchema.safeParse(input).success).toBe(true)
  })

  it('takes off at checkout exactly what the card says', () => {
    for (const offer of [
      { method: 'percent' as const, value: 1250 },
      { method: 'fixed' as const, value: 20_000 },
    ]) {
      const input = autoUpsellDiscountInput({ ...base, autoDiscount: offer }, [PAD])
      if (!input) throw new Error('no input')
      const cart = {
        lines: [
          { productId: MOUSE, quantity: 1, unitPricePaise: 250_000 },
          { productId: PAD, quantity: 1, unitPricePaise: 129_900 },
        ],
      }
      const out = evaluateDiscount(cart, inputRule('auto', input))
      expect(out.ok && out.amountPaise).toBe(upsellOffPaise(offer, 129_900))
      // Alone in the cart the suggested product is not discounted: it must come with something.
      const alone = evaluateDiscount(
        { lines: [{ productId: PAD, quantity: 1, unitPricePaise: 129_900 }] },
        inputRule('auto', input),
      )
      expect(alone.ok).toBe(false)
    }
  })
})

describe('upsellOffPaise and withAutoOffer', () => {
  it('never takes off more than the price, and rounds a percent to the rupee', () => {
    expect(upsellOffPaise({ method: 'fixed', value: 50_000 }, 30_000)).toBe(30_000)
    // 10% of ₹999 is ₹99.90: checkout rounds it to ₹100, and so does the card.
    expect(upsellOffPaise({ method: 'percent', value: 1000 }, 99_900)).toBe(10_000)
  })

  it('marks only the cards the discount covers', () => {
    const out = withAutoOffer(
      [card(PAD, 100_000), card(CABLE, 50_000)],
      { method: 'percent', value: 1000 },
      new Set([PAD]),
    )
    expect(out[0]?.variants[0]?.lessPaise).toBe(
      upsellOffPaise({ method: 'percent', value: 1000 }, 100_000),
    )
    expect(out[1]?.variants[0]?.lessPaise).toBeUndefined()
  })
})
