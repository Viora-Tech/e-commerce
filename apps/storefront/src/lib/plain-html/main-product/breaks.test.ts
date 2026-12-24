import { tierAmount } from '@commerce/money'
import { describe, expect, it } from 'vitest'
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
