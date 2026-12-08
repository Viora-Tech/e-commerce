import { describe, expect, it } from 'vitest'
import { BUY_NOW_PATH, buyNowCookiePaths, clearsOwnCart } from './buy-now-cookie'

describe('buyNowCookiePaths', () => {
  it('reaches only the Buy it now checkout, never /checkout or the cart', () => {
    expect(buyNowCookiePaths('')).toEqual([BUY_NOW_PATH])
    expect(BUY_NOW_PATH).toBe('/checkout/now')
  })

  it('adds the market folder’s copy, since a market cookie may move the address into it', () => {
    expect(buyNowCookiePaths('/ae')).toEqual(['/checkout/now', '/ae/checkout/now'])
    expect(buyNowCookiePaths('/en-us/')).toEqual(['/checkout/now', '/en-us/checkout/now'])
  })

  it('ignores a prefix that is not one folder', () => {
    expect(buyNowCookiePaths('/a/b')).toEqual(['/checkout/now'])
    expect(buyNowCookiePaths(null)).toEqual(['/checkout/now'])
  })
})

describe('clearsOwnCart', () => {
  it('clears the shopper’s cart only when it is the one checked out', () => {
    expect(clearsOwnCart('real', 'real')).toBe(true)
  })

  it('leaves the real cart after a Buy it now order (a different cart)', () => {
    expect(clearsOwnCart('real', 'buy-now')).toBe(false)
    expect(clearsOwnCart(null, 'buy-now')).toBe(false)
  })
})
