import { describe, expect, it } from 'vitest'
import {
  type DealDiscountRow,
  dealDiscountsFor,
  dealsOrNull,
  defaultEmiWidgetSettings,
  parseEmiWidgetSettings,
} from '../src/offer'

const NOW = new Date('2026-12-09T10:00:00Z')
const PRODUCT = 'p-1'

const row = (over: Partial<DealDiscountRow> = {}): DealDiscountRow => ({
  id: 'd-1',
  kind: 'code',
  code: 'SAVE10',
  type: 'order',
  method: 'percent',
  value: 1000,
  appliesTo: 'all',
  appliesToIds: [],
  productValues: null,
  minSubtotalPaise: null,
  minQuantity: null,
  goalBelow: null,
  customerEligibility: 'all',
  usageLimit: null,
  usedCount: 0,
  startsAt: null,
  endsAt: null,
  status: 'active',
  managedBy: null,
  ...over,
})

const shown = (rows: DealDiscountRow[], codeIds: string[] = [], collectionIds: string[] = []) =>
  dealDiscountsFor(rows, { productId: PRODUCT, collectionIds, codeIds, now: NOW })

describe('dealDiscountsFor: codes are private unless picked', () => {
  it('never shows a code the merchant did not pick, even an active one for everything', () => {
    expect(shown([row()])).toEqual([])
    expect(shown([row()], ['d-2'])).toEqual([])
  })

  it('shows a picked code', () => {
    expect(shown([row()], ['d-1'])).toEqual([
      { code: 'SAVE10', method: 'percent', value: 1000, minSubtotalPaise: null, minQuantity: null },
    ])
  })

  it('does not let a picked id show an automatic discount as a code, or a code without one', () => {
    expect(shown([row({ code: null })], ['d-1'])).toEqual([])
  })

  it('shows automatic discounts without picking, but not an app’s own', () => {
    const auto = row({ id: 'a-1', kind: 'automatic', code: null })
    expect(shown([auto])).toHaveLength(1)
    expect(shown([{ ...auto, managedBy: 'cart-upsell' }])).toEqual([])
  })

  it('lists picked codes in the merchant’s order, then automatic ones', () => {
    const rows = [
      row({ id: 'a-1', kind: 'automatic', code: null }),
      row({ id: 'd-1', code: 'ONE' }),
      row({ id: 'd-2', code: 'TWO' }),
    ]
    expect(shown(rows, ['d-2', 'd-1']).map((d) => d.code)).toEqual(['TWO', 'ONE', null])
  })
})

describe('dealDiscountsFor: only live discounts for this product', () => {
  it('hides disabled, not started, ended and used-up discounts', () => {
    const ids = ['d-1']
    expect(shown([row({ status: 'disabled' })], ids)).toEqual([])
    expect(shown([row({ startsAt: new Date('2026-12-10T00:00:00Z') })], ids)).toEqual([])
    expect(shown([row({ endsAt: new Date('2026-12-08T00:00:00Z') })], ids)).toEqual([])
    expect(shown([row({ usageLimit: 5, usedCount: 5 })], ids)).toEqual([])
    expect(shown([row({ endsAt: new Date('2026-12-31T00:00:00Z') })], ids)).toHaveLength(1)
  })

  it('hides discounts for some customers only, and types one line cannot describe', () => {
    expect(shown([row({ customerEligibility: 'segments' })], ['d-1'])).toEqual([])
    expect(shown([row({ type: 'bxgy' })], ['d-1'])).toEqual([])
    expect(shown([row({ type: 'combo' })], ['d-1'])).toEqual([])
    expect(shown([row({ goalBelow: 5 })], ['d-1'])).toEqual([])
  })

  it('needs the product or one of its collections when the discount is narrowed', () => {
    const byProduct = row({ type: 'products', appliesTo: 'products', appliesToIds: ['p-2'] })
    expect(shown([byProduct], ['d-1'])).toEqual([])
    expect(shown([{ ...byProduct, appliesToIds: [PRODUCT] }], ['d-1'])).toHaveLength(1)
    const byCollection = row({ appliesTo: 'collections', appliesToIds: ['c-1'] })
    expect(shown([byCollection], ['d-1'], ['c-2'])).toEqual([])
    expect(shown([byCollection], ['d-1'], ['c-1'])).toHaveLength(1)
  })

  it('takes the product’s own value from a per-product discount', () => {
    const per = row({
      type: 'products',
      appliesTo: 'products',
      appliesToIds: [PRODUCT, 'p-2'],
      method: 'fixed',
      value: 0,
      productValues: { [PRODUCT]: 30_000, 'p-2': 10_000 },
    })
    expect(shown([per], ['d-1'])[0]?.value).toBe(30_000)
    expect(shown([{ ...per, productValues: { 'p-2': 10_000 } }], ['d-1'])).toEqual([])
  })
})

describe('offers settings', () => {
  it('are all off by default, and old settings read the same (no loyalty kind: owner, 9 Dec)', () => {
    expect(defaultEmiWidgetSettings.offers).toEqual({
      payment: false,
      bankOffers: [],
      discounts: false,
      codeIds: [],
      freeShipping: false,
    })
    const old = parseEmiWidgetSettings({ providers: ['snapmint'], offersText: 'Hi' })
    expect(old.offers.payment).toBe(false)
    expect(old.offersText).toBe('Hi')
  })

  it('drop bank offer rows with no title and repeated code ids', () => {
    const s = parseEmiWidgetSettings({
      offers: {
        payment: true,
        bankOffers: [{ title: '  ' }, { title: '10% off on HDFC', detail: 'Above ₹5,000' }],
        codeIds: ['0b7c6f2e-8d1a-4a51-9e3f-2a1b3c4d5e6f', '0b7c6f2e-8d1a-4a51-9e3f-2a1b3c4d5e6f'],
      },
    })
    expect(s.offers.bankOffers).toEqual([{ title: '10% off on HDFC', detail: 'Above ₹5,000' }])
    expect(s.offers.codeIds).toHaveLength(1)
  })
})

describe('dealsOrNull', () => {
  it('is null when nothing can show', () => {
    const none = { upi: null, bankOffers: [], discounts: [], shipping: null }
    expect(dealsOrNull(none)).toBeNull()
    expect(dealsOrNull({ ...none, bankOffers: [{ title: 'HDFC', detail: '' }] })).not.toBeNull()
  })
})
