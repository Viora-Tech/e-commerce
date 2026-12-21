import { describe, expect, it } from 'vitest'
import { newProduct } from '../src/lib/new-product'
import { type OwnCode, ownDiscount } from '../src/lib/own-code'

const NOW = new Date('2026-12-20T06:30:00.000Z')
const FORM: OwnCode = {
  code: ' diwali-10 ',
  gives: 'percent',
  amount: '10',
  ends: 'week',
  oncePerCustomer: true,
}
const problem = (change: Partial<OwnCode>) => {
  const asked = ownDiscount({ ...FORM, ...change }, NOW)
  return 'problem' in asked ? asked.problem : null
}
const input = (change: Partial<OwnCode>) => {
  const asked = ownDiscount({ ...FORM, ...change }, NOW)
  return 'input' in asked ? asked.input : null
}

describe('a new product', () => {
  it('is a draft with one variant and the price in paise', () => {
    expect(newProduct('  Kurta ', '499.50')).toEqual({
      input: {
        title: 'Kurta',
        status: 'draft',
        options: [],
        variants: [{ optionValues: [], pricePaise: 49950 }],
      },
    })
  })

  it('may wait for its price, but not for its name', () => {
    expect(newProduct('Kurta', '')).toMatchObject({ input: { variants: [{ pricePaise: null }] } })
    expect(newProduct('  ', '499')).toEqual({ problem: 'title' })
    expect(newProduct('Kurta', 'abc')).toEqual({ problem: 'price' })
  })
})

describe("a discount code of the member's own", () => {
  it('goes out in capitals, in basis points, once per customer', () => {
    expect(input({})).toMatchObject({
      code: 'DIWALI-10',
      type: 'order',
      method: 'percent',
      value: 1000,
      usagePerCustomer: 1,
      endsAt: new Date('2026-12-27T06:30:00.000Z'),
    })
  })

  it('sends rupees in paise and free shipping without an amount', () => {
    expect(input({ gives: 'fixed', amount: '200', ends: 'never' })).toMatchObject({
      method: 'fixed',
      value: 20000,
      endsAt: null,
    })
    expect(input({ gives: 'free_shipping', amount: '' })).toMatchObject({
      type: 'shipping',
      value: 0,
    })
  })

  it('names what has to be fixed', () => {
    expect(problem({ code: 'A' })).toBe('code')
    expect(problem({ code: 'TWO WORDS' })).toBe('code')
    expect(problem({ amount: '0' })).toBe('percent')
    expect(problem({ amount: '150' })).toBe('percent')
    expect(problem({ gives: 'fixed', amount: '0' })).toBe('amount')
    expect(problem({ gives: 'fixed', amount: '' })).toBe('amount')
  })
})
