import { describe, expect, it } from 'vitest'
import {
  dealGroups,
  dealItems,
  dealsSummary,
  discountSavingPaise,
} from '../src/app-blocks/emi-deals-view'
import type { EmiDealDiscount, EmiDeals } from '../src/app-blocks/emi-offers-types'

const NONE: EmiDeals = { upi: null, bankOffers: [], discounts: [], shipping: null }

const code = (over: Partial<EmiDealDiscount> = {}): EmiDealDiscount => ({
  code: 'SAVE10',
  method: 'percent',
  value: 1000,
  minSubtotalPaise: null,
  minQuantity: null,
  ...over,
})

describe('dealItems', () => {
  it('lists nothing without deals', () => {
    expect(dealItems(null, 1_349_900)).toEqual([])
    expect(dealItems(NONE, 1_349_900)).toEqual([])
  })

  it('works out the UPI saving as checkout charges it (whole rupees)', () => {
    // 3% of ₹13,499 = ₹404.97, which checkout takes off as ₹405.
    const [upi] = dealItems({ ...NONE, upi: { type: 'percent', value: -300 } }, 1_349_900)
    expect(upi).toMatchObject({ kind: 'upi', title: '3% off with UPI', savingPaise: 40_500 })
    expect(upi?.detail).toBe('Pay by UPI at checkout and you pay ₹13,094.')
  })

  it('names a fixed UPI discount in rupees', () => {
    const [upi] = dealItems({ ...NONE, upi: { type: 'fixed', value: -10_000 } }, 500_000)
    expect(upi).toMatchObject({ title: '₹100 off with UPI', savingPaise: 10_000 })
  })

  it('ignores a UPI fee (a positive adjustment)', () => {
    expect(dealItems({ ...NONE, upi: { type: 'percent', value: 200 } }, 500_000)).toEqual([])
  })

  it('shows the merchant’s bank offers as typed, with no saving claimed', () => {
    const items = dealItems(
      { ...NONE, bankOffers: [{ title: '10% off on HDFC credit cards', detail: '' }] },
      500_000,
    )
    expect(items).toEqual([
      {
        key: 'bank:0',
        kind: 'bank',
        title: '10% off on HDFC credit cards',
        detail: null,
        savingPaise: null,
        code: null,
      },
    ])
  })

  it('gives a code its saving and its Copy code value', () => {
    const [d] = dealItems({ ...NONE, discounts: [code()] }, 1_000_000)
    expect(d).toMatchObject({
      kind: 'code',
      title: '10% off',
      code: 'SAVE10',
      savingPaise: 100_000,
    })
    // The saving is the row's chip, not part of this line.
    expect(d?.detail).toBe('with code SAVE10')
  })

  it('marks an automatic discount as needing no code', () => {
    const [d] = dealItems(
      { ...NONE, discounts: [code({ code: null, method: 'fixed', value: 50_000 })] },
      1_000_000,
    )
    expect(d).toMatchObject({
      kind: 'automatic',
      title: '₹500 off',
      code: null,
      savingPaise: 50_000,
    })
    expect(d?.detail).toContain('no code needed')
  })

  it('claims no saving when one item does not reach the discount', () => {
    const [byOrder] = dealItems(
      { ...NONE, discounts: [code({ minSubtotalPaise: 2_000_000 })] },
      1_000_000,
    )
    expect(byOrder?.savingPaise).toBeNull()
    expect(byOrder?.detail).toContain('On orders above ₹20,000')
    const [byItems] = dealItems({ ...NONE, discounts: [code({ minQuantity: 2 })] }, 1_000_000)
    expect(byItems?.savingPaise).toBeNull()
    expect(byItems?.detail).toContain('When you buy 2 or more')
  })

  it('says free shipping or how much more is needed', () => {
    const shipping = { charged: true, freeAbovePaise: 99_900 }
    expect(dealItems({ ...NONE, shipping }, 100_000)[0]?.title).toBe('Free shipping on this item')
    const short = dealItems({ ...NONE, shipping }, 50_000)[0]
    expect(short?.title).toBe('Add ₹499 more for free shipping')
    expect(short?.detail).toBe('Free shipping on orders above ₹999')
    expect(
      dealItems({ ...NONE, shipping: { charged: false, freeAbovePaise: null } }, 50_000)[0]?.title,
    ).toBe('Free shipping on every order')
    expect(
      dealItems({ ...NONE, shipping: { charged: true, freeAbovePaise: null } }, 50_000),
    ).toEqual([])
  })
})

describe('dealsSummary', () => {
  it('counts the offers and names the largest rupee saving', () => {
    const items = dealItems(
      {
        ...NONE,
        upi: { type: 'percent', value: -300 },
        bankOffers: [{ title: 'HDFC', detail: '' }],
        discounts: [code({ value: 200 })],
        shipping: { charged: true, freeAbovePaise: 99_900 },
      },
      1_349_900,
    )
    expect(dealsSummary(items)).toEqual({ count: 4, bestSavingPaise: 40_500 })
  })

  it('has no saving when none is a rupee amount', () => {
    const items = dealItems({ ...NONE, bankOffers: [{ title: 'HDFC', detail: '' }] }, 100_000)
    expect(dealsSummary(items)).toEqual({ count: 1, bestSavingPaise: null })
  })
})

describe('dealGroups', () => {
  it('groups payment, discounts, rewards and shipping in that order, skipping empty ones', () => {
    const items = dealItems(
      {
        ...NONE,
        shipping: { charged: false, freeAbovePaise: null },
        discounts: [code()],
        upi: { type: 'percent', value: -300 },
      },
      1_000_000,
    )
    expect(dealGroups(items).map((g) => g.id)).toEqual(['payment', 'discounts', 'shipping'])
  })
})

describe('discountSavingPaise', () => {
  it('never saves more than the price, and nothing for free shipping', () => {
    expect(discountSavingPaise(code({ method: 'fixed', value: 900_000 }), 500_000)).toBe(500_000)
    expect(discountSavingPaise(code({ method: 'free_shipping', value: 0 }), 500_000)).toBeNull()
  })
})
