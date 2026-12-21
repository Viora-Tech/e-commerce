import { describe, expect, it } from 'vitest'
import { cardPrices } from './card-prices'

const v = (id: string, pricePaise: number | null, stock: number) => ({
  id,
  pricePaise,
  mrpPaise: pricePaise == null ? null : pricePaise + 100,
  stock,
})
const inStock = (x: { stock: number }) => x.stock > 0

describe('cardPrices', () => {
  it('shows the cheapest variant that sells, not a cheaper sold-out one', () => {
    expect(cardPrices([v('a', 500, 0), v('b', 900, 2), v('c', 900, 0)], inStock)).toEqual({
      pricePaise: 900,
      mrpPaise: 1000,
      variantPrices: [{ id: 'b', pricePaise: 900 }],
    })
  })

  it('keeps every selling variant, so the card can read "From"', () => {
    expect(cardPrices([v('a', 500, 1), v('b', 900, 2)], inStock).variantPrices).toHaveLength(2)
  })

  it('falls back to every variant when the product is sold out', () => {
    const sold = cardPrices([v('a', 500, 0), v('b', 900, 0)], inStock)
    expect(sold.pricePaise).toBe(500)
    expect(sold.variantPrices).toHaveLength(2)
  })

  it('leaves a single variant and an unpriced product to the card', () => {
    expect(cardPrices([v('a', 500, 1)], inStock).variantPrices).toBeUndefined()
    expect(cardPrices([v('a', null, 1)], inStock).pricePaise).toBeNull()
  })
})
