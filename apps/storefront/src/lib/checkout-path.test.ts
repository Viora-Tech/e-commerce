import { describe, expect, it } from 'vitest'
import { checkoutReturnPath, isCheckoutPath, liquidLayoutForPath } from './checkout-path'

describe('isCheckoutPath', () => {
  it('matches the checkout and the pages under it', () => {
    for (const p of ['/checkout', '/checkout/', '/checkout/thank-you/1001', '/checkout/pay/7']) {
      expect(isCheckoutPath(p)).toBe(true)
    }
  })

  // Owner, 1 Dec 2026: the US market's checkout (`/us/checkout`) showed the theme's header.
  it('matches the checkout in a market folder', () => {
    for (const p of ['/us/checkout', '/en-us/checkout/pay/7', '/ae/checkout/thank-you/1']) {
      expect(isCheckoutPath(p)).toBe(true)
    }
  })

  // The admin checkout editor's preview draws the checkout bare, like the checkout itself.
  it('matches the checkout editor preview', () => {
    expect(isCheckoutPath('/checkout-preview')).toBe(true)
  })

  it('leaves the rest of the store alone', () => {
    for (const p of ['/', '/cart', '/checkouts', '/products/checkout', '/account']) {
      expect(isCheckoutPath(p)).toBe(false)
    }
  })
})

describe('liquidLayoutForPath', () => {
  const layout = { head: '<script src="reveal.js"></script>' }

  // Hydration fix: an imported theme's scripts rewrote the checkout's headings before React
  // hydrated them (#418), so the theme's shell never wraps a checkout page.
  it('never wraps a checkout page in the imported theme', () => {
    expect(liquidLayoutForPath(layout, '/checkout')).toBeNull()
    expect(liquidLayoutForPath(layout, '/checkout/thank-you/1001')).toBeNull()
  })

  it('keeps the theme everywhere else', () => {
    expect(liquidLayoutForPath(layout, '/cart')).toBe(layout)
    expect(liquidLayoutForPath(null, '/cart')).toBeNull()
  })
})

describe('checkoutReturnPath', () => {
  it('keeps Buy it now’s checkout on itself after signing in, in a market folder too', () => {
    expect(checkoutReturnPath('/checkout/now')).toBe('/checkout/now')
    expect(checkoutReturnPath('/ae/checkout/now')).toBe('/checkout/now')
  })

  it('is the ordinary checkout everywhere else', () => {
    expect(checkoutReturnPath('/checkout')).toBe('/checkout')
    expect(checkoutReturnPath('/us/checkout')).toBe('/checkout')
  })
})
