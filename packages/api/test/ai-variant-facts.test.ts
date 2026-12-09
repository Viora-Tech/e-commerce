/** Ask AI (9 Dec): productDetails gives each variant's cost price and profit before GST. */
import { describe, expect, it } from 'vitest'
import { priceBeforeGst, variantPriceFacts } from '../src/services/ai/assistant/variant-facts'

const fmt = {
  money: (paise: number) => `₹${Math.round(paise / 100).toLocaleString('en-IN')}`,
  title: (t: string) => t,
}

describe('productDetails price facts', () => {
  it('says the cost price and takes the GST off before profit (UNIUS Black Lotus)', () => {
    const facts = variantPriceFacts(
      [
        {
          title: 'Default',
          pricePaise: 1_349_900,
          mrpPaise: null,
          costPaise: 913_186,
          gstRatePercent: 18,
        },
      ],
      fmt,
    )
    expect(facts).toEqual([
      { label: 'Price', value: '₹13,499, GST 18% included' },
      { label: 'Cost price', value: '₹9,132 per piece (weighted average landed cost)' },
      { label: 'Price before GST', value: '₹11,440' },
      {
        label: 'Profit per piece before GST',
        value:
          '₹2,308 (price before GST − cost price; before discounts, shipping, packing and fees)',
      },
    ])
  })

  it('says plainly when a variant has no cost price, and gives no profit', () => {
    const facts = variantPriceFacts(
      [{ title: 'Red', pricePaise: 99_900, mrpPaise: 129_900, costPaise: null, gstRatePercent: 0 }],
      fmt,
    )
    expect(facts).toEqual([
      { label: 'Price, Red', value: '₹999 (MRP ₹1,299)' },
      { label: 'Cost price, Red', value: 'not set on this variant (no cost price)' },
    ])
  })

  it('a price with no GST inside stays whole', () => {
    expect(priceBeforeGst(11_800, 18)).toBe(10_000)
    expect(priceBeforeGst(11_800, 0)).toBe(11_800)
    const facts = variantPriceFacts(
      [
        {
          title: 'Default',
          pricePaise: 50_000,
          mrpPaise: null,
          costPaise: 30_000,
          gstRatePercent: 0,
        },
      ],
      fmt,
    )
    expect(facts.map((f) => f.label)).toEqual([
      'Price',
      'Cost price',
      'Profit per piece before GST',
    ])
    expect(facts[2]?.value.startsWith('₹200 ')).toBe(true)
  })
})
