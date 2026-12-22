import { describe, expect, it } from 'vitest'
import {
  openingPayment,
  parseCheckoutPay,
  payQuery,
  preselectedPayment,
  rememberEmiFirst,
  takeEmiFirst,
} from './checkout-pay'

function memoryStorage(): Storage {
  const m = new Map<string, string>()
  return {
    get length() {
      return m.size
    },
    clear: () => m.clear(),
    getItem: (k) => m.get(k) ?? null,
    key: (i) => [...m.keys()][i] ?? null,
    removeItem: (k) => void m.delete(k),
    setItem: (k, v) => void m.set(k, v),
  }
}

describe('checkout ?pay=', () => {
  it('reads only the known values', () => {
    expect(parseCheckoutPay('snapmint')).toBe('snapmint')
    expect(parseCheckoutPay('razorpay_emi')).toBe('razorpay_emi')
    expect(parseCheckoutPay('cashfree_emi')).toBe('cashfree_emi')
    for (const bad of ['', 'SNAPMINT', 'razorpay', 'cod', 'snapmint ', undefined, null, 1]) {
      expect(parseCheckoutPay(bad)).toBeNull()
    }
    // `?pay=a&pay=b` arrives as an array: ignored.
    expect(parseCheckoutPay(['snapmint', 'razorpay_emi'])).toBeNull()
  })

  it('carries a value on to the next hop', () => {
    expect(payQuery('snapmint')).toBe('?pay=snapmint')
    expect(payQuery(null)).toBe('')
    expect(payQuery(undefined)).toBe('')
  })

  it('preselects the provider only when the store offers it for this cart', () => {
    const offered = ['razorpay', 'snapmint', 'cod']
    expect(preselectedPayment('snapmint', offered)).toBe('snapmint')
    expect(preselectedPayment('razorpay_emi', offered)).toBe('razorpay')
    expect(preselectedPayment('cashfree_emi', offered)).toBeNull()
    expect(preselectedPayment('snapmint', ['razorpay', 'cod'])).toBeNull()
    expect(preselectedPayment(null, offered)).toBeNull()
    expect(preselectedPayment('velocity', ['razorpay', 'velocity'])).toBe('velocity')
    expect(parseCheckoutPay('velocity')).toBe('velocity')
  })

  it('remembers card EMI for the pay page once, and forgets it otherwise', () => {
    const store = memoryStorage()
    rememberEmiFirst('razorpay_emi', store)
    expect(takeEmiFirst(store)).toBe(true)
    expect(takeEmiFirst(store)).toBe(false)
    rememberEmiFirst('razorpay_emi', store)
    rememberEmiFirst('snapmint', store)
    expect(takeEmiFirst(store)).toBe(false)
    rememberEmiFirst('razorpay_emi', store)
    rememberEmiFirst(null, store)
    expect(takeEmiFirst(store)).toBe(false)
  })
})

describe('openingPayment after a lender did not take the payment', () => {
  it('moves to a gateway, never onto the other lender', () => {
    expect(openingPayment(null, 'velocity', ['velocity', 'snapmint', 'razorpay'])).toBe('razorpay')
    expect(openingPayment(null, 'snapmint', ['snapmint', 'velocity', 'cod'])).toBe('velocity')
  })
})
