import {
  formatPresentment,
  formatPresentmentCart,
  type MarketPricing,
  tierAmount,
} from '@commerce/money'
import { describe, expect, it } from 'vitest'
import {
  BREAKS_ISLAND,
  type BreaksMarket,
  breaksHtml,
  breaksMarket,
  type PlainBreaks,
} from './breaks'
import { BREAKS_DRAW } from './breaks-draw'

// `qbTierAmount` must charge exactly what the cart charges (`tierAmount`).
const qbTierAmount = new Function(`${BREAKS_DRAW}\nreturn qbTierAmount`)() as typeof tierAmount

describe('plain Quantity breaks math', () => {
  it('prices every tier the way the cart does', () => {
    let seed = 7
    const rand = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648
      return seed % n
    }
    for (let i = 0; i < 3000; i++) {
      const lines = Array.from({ length: 1 + rand(4) }, () => ({
        productId: 'p',
        quantity: 1 + rand(3),
        unitPricePaise: 100 * rand(9000) + (rand(4) === 0 ? rand(100) : 0),
      }))
      const method = (['percent', 'fixed', 'price'] as const)[rand(3)] ?? 'percent'
      const tier = {
        quantity: 1 + rand(6),
        method,
        value: method === 'percent' ? rand(10_001) : 100 * rand(20_000) + rand(100),
      }
      expect(qbTierAmount(lines, tier)).toBe(tierAmount(lines, tier))
    }
  })
})

describe('plain Quantity breaks in a market', () => {
  // The island's `market` must word every amount as the server's `formatPresentment` does.
  const src = BREAKS_ISLAND.slice(
    BREAKS_ISLAND.indexOf('function minorOf(paise)'),
    BREAKS_ISLAND.indexOf('function money(paise)'),
  )
  type Cart = {
    fmt: (paise: number, picks: { id: string; pricePaise: number }[], gross: number) => string
    fixed: (id: string) => boolean
  } | null
  const island = (m: BreaksMarket) =>
    new Function('data', `${src}\nreturn { market: market, cart: cart }`)({ m }) as {
      market: (paise: number) => string
      cart: Cart
    }
  const islandMarket = (m: BreaksMarket) => island(m).market

  it("sums a catalog's fixed prices like formatPresentmentCart", () => {
    const markets: MarketPricing[] = [
      { currency: 'AED', rate: 0.0431, adjustmentBp: 250, rounding: 'x99', fixedMinor: { a: 9_900, b: 15_000 } },
      { currency: 'JPY', rate: 1.79, adjustmentBp: 0, rounding: 'whole', fixedMinor: { a: 7_000 } },
      { currency: 'INR', rate: 1, adjustmentBp: 0, rounding: 'none', fixedMinor: { b: 300_000 } },
    ]
    const v = { a: 359_900, b: 499_900, c: 129_900 }
    const sets: (keyof typeof v)[][] = [['a'], ['a', 'a', 'c'], ['b', 'c'], ['c', 'c'], ['a', 'b', 'c']]
    for (const p of markets) {
      const cart = island(breaksMarket(p, ['a', 'b', 'c'])).cart
      expect(cart).not.toBeNull()
      for (const set of sets) {
        const picks = set.map((id) => ({ id, pricePaise: v[id] }))
        const gross = picks.reduce((n, x) => n + x.pricePaise, 0)
        const lines = picks.map((x) => ({ variantId: x.id, quantity: 1, unitPricePaise: x.pricePaise, linePaise: x.pricePaise }))
        for (const paise of [gross, Math.round(gross * 0.9), gross - 50_000]) {
          expect(cart?.fmt(paise, picks, gross)).toBe(formatPresentmentCart(paise, lines, gross, p))
        }
      }
      expect(cart?.fixed('c')).toBe(false)
    }
    expect(island(breaksMarket(markets[0] as MarketPricing, ['c'])).cart).toBeNull()
  })

  it('converts like formatPresentment in every rounding and currency', () => {
    const markets: MarketPricing[] = [
      { currency: 'AED', rate: 0.0431, adjustmentBp: 250, rounding: 'x99' },
      { currency: 'AED', rate: 0.04310344827586207, adjustmentBp: 0, rounding: 'none' },
      { currency: 'JPY', rate: 1.79, adjustmentBp: 0, rounding: 'whole' },
      { currency: 'JPY', rate: 1.79, adjustmentBp: -500, rounding: 'x99' },
      { currency: 'KWD', rate: 0.0037, adjustmentBp: 0, rounding: 'x99' },
      { currency: 'INR', rate: 1, adjustmentBp: 1000, rounding: 'none' },
      { currency: 'INR', rate: 1, adjustmentBp: 0, rounding: 'none' },
      { currency: 'CHF', rate: 0.0105, adjustmentBp: 0, rounding: 'whole' },
      { currency: 'XYZ', rate: 2, adjustmentBp: 0, rounding: 'none' },
    ]
    for (const p of markets) {
      const fn = islandMarket(breaksMarket(p))
      for (const paise of [0, 1, 99, 100, 49_900, 359_900, 719_800, 1_234_567, 99_999_999]) {
        expect(fn(paise)).toBe(formatPresentment(paise, p))
      }
    }
  })

  it('draws the first state converted and hands the island the market', () => {
    const data = {
      deal: {
        id: 'd',
        title: 'Deal',
        tiers: [
          { quantity: 1, method: 'percent', value: 0, name: '', label: '', badge: '' },
          { quantity: 2, method: 'percent', value: 1000, name: '', label: '', badge: 'Popular' },
        ],
        defaultQuantity: 2,
        extras: null,
      },
      product: {
        id: 'p',
        title: 'Pad',
        firstVariantId: 'v',
        options: [],
        variants: [
          { id: 'v', title: 'Default', pricePaise: 359_900, cap: null, purchasable: true, optionValueIds: [] },
        ],
      },
      look: {
        heading: 'Bundle and save',
        savings: 'amount',
        accentColour: '',
        savingColour: '',
        cardColour: '',
        corners: 'theme',
        showEach: true,
        showPicker: false,
        showBadge: true,
        hideStepper: false,
      },
      style: '',
    } as unknown as PlainBreaks
    const p: MarketPricing = { currency: 'AED', rate: 0.0431, adjustmentBp: 0, rounding: 'x99' }
    const html = breaksHtml(data, () => 'RUPEES', null, p)
    expect(html).toContain(formatPresentment(647_820, p))
    expect(html).not.toContain('RUPEES')
    expect(html).toContain('"m":{"currency":"AED","rate":0.0431,"adjustmentBp":0,"rounding":"x99","digits":2,"locale":"en-AE"}')
    // A fixed price: the sum of fixed unit prices, no "each", and the island gets the prices.
    const fixed = breaksHtml(data, () => 'RUPEES', null, { ...p, fixedMinor: { v: 15_000 } })
    expect(fixed).toContain(formatPresentmentCart(647_820, [{ variantId: 'v', quantity: 1, unitPricePaise: 359_900, linePaise: 359_900 }, { variantId: 'v', quantity: 1, unitPricePaise: 359_900, linePaise: 359_900 }], 719_800, { ...p, fixedMinor: { v: 15_000 } }))
    expect(fixed).not.toContain(' each')
    expect(fixed).toContain('"locale":"en-AE","fixed":{"v":15000}}')
  })
})
