import type { CatalogView } from '@commerce/core'
import { describe, expect, it } from 'vitest'
import {
  fromCatalog,
  pricesToSave,
  pricingOf,
  withoutBlank,
  withPicked,
  withTyped,
} from './catalog-form-state'

const price = (variantId: string, currency: string, amount: number, compareAt?: number) => ({
  variantId,
  productId: 'p',
  title: 'Shirt',
  variantTitle: 'Default',
  currency,
  amountMinor: amount,
  compareAtMinor: compareAt ?? null,
  pricePaise: 100_000,
})

const catalog = (prices: CatalogView['prices']): CatalogView => ({
  id: 'c',
  name: 'Abroad',
  status: 'active',
  scope: 'all',
  priceAdjustmentBp: 0,
  includeCompareAt: true,
  productCount: 1,
  fixedPriceCount: prices.length,
  markets: [],
  productIds: [],
  collectionIds: [],
  prices,
})

const saved = (prices: ReturnType<typeof fromCatalog>['prices']) =>
  pricesToSave(prices).prices.map((p) => [p.variantId, p.currency, p.amountMinor, p.compareAtMinor])

describe('catalog prices in several currencies', () => {
  it('one box per distinct currency of the picked markets, the rupee aside', () => {
    const markets = [
      { id: 'in', currency: 'INR' },
      { id: 'us', currency: 'USD' },
      { id: 'sea', currency: 'USD' },
      { id: 'ae', currency: 'AED' },
      { id: 'jp', currency: 'JPY' },
    ]
    expect(pricingOf(markets, ['us', 'sea', 'ae'])).toEqual({
      rupeeLocked: false,
      currencies: ['USD', 'AED'],
    })
    expect(pricingOf(markets, ['in', 'jp'])).toEqual({ rupeeLocked: true, currencies: ['JPY'] })
  })

  it('saves every price back as it was, whatever its currency and decimals', () => {
    const form = fromCatalog(
      catalog([
        price('a', 'AUD', 4935, 6999),
        price('a', 'JPY', 1500),
        price('a', 'KWD', 12_345),
        price('b', 'EUR', 435),
      ]),
    )
    expect(saved(form.prices)).toEqual([
      ['a', 'AUD', 4935, 6999],
      ['a', 'JPY', 1500, null],
      ['a', 'KWD', 12_345, null],
      ['b', 'EUR', 435, null],
    ])
  })

  it('typing in one currency leaves the others, and an empty box is not saved', () => {
    const form = fromCatalog(catalog([price('a', 'AUD', 4900), price('a', 'EUR', 2900)]))
    const item = { id: 'a', title: 'Shirt' }
    const typed = withTyped(form.prices, item, 'USD', 'amount', '31')
    expect(saved(typed)).toEqual([
      ['a', 'AUD', 4900, null],
      ['a', 'EUR', 2900, null],
      ['a', 'USD', 3100, null],
    ])
    const emptied = withTyped(typed, item, 'AUD', 'amount', '')
    expect(saved(emptied).map((p) => p[1])).toEqual(['EUR', 'USD'])
    expect(withoutBlank(emptied, 'a', 'AUD')).toHaveLength(2)
  })

  it('taking a variant off keeps its price in a currency no market uses', () => {
    const form = fromCatalog(catalog([price('a', 'AUD', 4900), price('a', 'EUR', 2900)]))
    const off = withPicked(form.prices, [], ['AUD'])
    expect(saved(off)).toEqual([['a', 'EUR', 2900, null]])
    const added = withPicked(off, ['b'], ['AUD', 'USD'])
    expect(added.map((p) => [p.variantId, p.currency])).toEqual([
      ['a', 'EUR'],
      ['b', 'AUD'],
      ['b', 'USD'],
    ])
    expect(saved(added)).toEqual([['a', 'EUR', 2900, null]])
  })

  it('names a box that is not a price', () => {
    const item = { id: 'a', title: 'Shirt' }
    expect(pricesToSave(withTyped([], item, 'AUD', 'amount', 'abc')).error).toBe('badAmount')
    expect(pricesToSave(withTyped([], item, 'AUD', 'compareAt', '10')).error).toBe('badAmount')
    const low = withTyped(withTyped([], item, 'AUD', 'amount', '10'), item, 'AUD', 'compareAt', '9')
    expect(pricesToSave(low).error).toBe('compareAtLow')
  })
})
