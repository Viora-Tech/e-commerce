import { dealItems, type EmiDeals } from '@commerce/blocks'
import { formatMoney } from '@commerce/money'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import EmiDealsList from '../../../../../../packages/blocks/src/app-blocks/emi-deals-list'
import { EMI_DRAW } from './emi-draw'

type Item = ReturnType<typeof dealItems>[number]
type Draw = {
  emDeals: (d: EmiDeals | undefined, price: number, R: (p: number) => string) => Item[]
  emDealsList: (items: Item[], I: Record<string, string>, R: (p: number) => string) => string
}
// The plain page's Offers rows and list, from the same source the server and island run.
const draw = new Function(`${EMI_DRAW}; return { emDeals: emDeals, emDealsList: emDealsList };`)() as Draw
const R = (p: number) => formatMoney(p, 'INR', { whole: true })
const icon = (name: string) => `<svg data-icon="${name}"></svg>`

const ALL: EmiDeals = {
  upi: { type: 'percent', value: -500 },
  bankOffers: [
    { title: '10% off with HDFC cards', detail: 'Up to ₹1,500' },
    { title: 'Axis <b>&', detail: '' },
  ],
  discounts: [
    { code: 'SAVE10', method: 'percent', value: 1000, minSubtotalPaise: 500000, minQuantity: null },
    { code: 'FLAT500', method: 'fixed', value: 50000, minSubtotalPaise: null, minQuantity: 2 },
    { code: null, method: 'percent', value: 1250, minSubtotalPaise: null, minQuantity: null },
    { code: 'SHIP', method: 'free_shipping', value: 0, minSubtotalPaise: 0, minQuantity: null },
  ],
  shipping: { charged: true, freeAbovePaise: 300000 },
}
const CASES: EmiDeals[] = [
  ALL,
  { upi: { type: 'fixed', value: -2500 }, bankOffers: [], discounts: [], shipping: null },
  { upi: { type: 'percent', value: -333 }, bankOffers: [], discounts: [], shipping: { charged: false, freeAbovePaise: null } },
  { upi: null, bankOffers: [], discounts: [], shipping: { charged: true, freeAbovePaise: null } },
]
const PRICES = [0, 99900, 149950, 299999, 300000, 649900, 1299900]

describe('plain EMI offers (emDeals)', () => {
  it('lists the same rows as React dealItems for every price', () => {
    for (const deals of CASES) {
      for (const price of PRICES) {
        expect(draw.emDeals(deals, price, R)).toEqual(dealItems(deals, price))
      }
    }
  })

  it('draws the Offers list as React EmiDealsList does', () => {
    const I = { payment16: icon('payment'), shipping16: icon('shipping') }
    for (const price of PRICES) {
      const items = dealItems(ALL, price)
      // React draws its `<Icon>`; swap in the same marks the plain page is handed.
      const react = renderToStaticMarkup(createElement(EmiDealsList, { items }))
        .replace(/<svg[^>]*icon--payment[\s\S]*?<\/svg>/g, I.payment16)
        .replace(/<svg[^>]*icon--shipping[\s\S]*?<\/svg>/g, I.shipping16)
      // The copy button's `data-emi-copy` is the island's hook (React uses onClick).
      const plain = draw.emDealsList(items, I, R).replace(/ data-emi-copy="[^"]*"/g, '')
      expect(plain).toBe(react)
    }
  })
})
