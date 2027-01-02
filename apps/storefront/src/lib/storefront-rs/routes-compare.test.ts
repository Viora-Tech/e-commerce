import { describe, expect, it } from 'vitest'
import {
  compareLocations,
  handoffPartsDiffering,
  loggedLocation,
  normaliseLocation,
} from './routes-compare'

const STORE = '0190cccc-0000-7000-8000-000000000003'
const CART = '0190bbbb-0000-7000-8000-000000000002'
const ME = '0190dddd-0000-7000-8000-000000000004'
const handoff = (cart: string, customer: string, exp: number, mac: string, query = '') =>
  `https://checkout.shop.in/c/${STORE}.${cart}.${customer}.${exp}.${mac}${query}`

describe('normaliseLocation', () => {
  it('hides order-view tokens', () => {
    expect(normaliseLocation('/checkout/thank-you/2441?t=abc.123.xyz')).toBe(
      '/checkout/thank-you/2441?t=*',
    )
    expect(normaliseLocation('/checkout/thank-you/D57?t=a.b.c&wait=1')).toBe(
      '/checkout/thank-you/D57?t=*&wait=1',
    )
    expect(normaliseLocation(null)).toBe('')
  })

  it('keeps a hand-off token’s ids and drops its expiry and mac', () => {
    expect(normaliseLocation(handoff(CART, '-', 1767225720000, 'CVYh-_x', '?pay=snapmint'))).toBe(
      `https://checkout.shop.in/c/${STORE}.${CART}.-.*?pay=snapmint`,
    )
    expect(normaliseLocation(handoff(CART, ME, 1, 'm'))).toBe(
      normaliseLocation(handoff(CART, ME, 2, 'n')),
    )
  })

  it('leaves plain paths alone', () => {
    for (const p of ['/', '/cart', '/checkout', '/checkout/now?step=payment', '/checkout?pay=x']) {
      expect(normaliseLocation(p)).toBe(p)
    }
  })
})

describe('compareLocations', () => {
  it('is the same when only the tokens’ time and mac differ', () => {
    expect(compareLocations(handoff(CART, ME, 1, 'a'), handoff(CART, ME, 9, 'b'))).toEqual({
      same: true,
    })
    expect(compareLocations('/checkout/back/5?t=x', '/checkout/back/5?t=y')).toEqual({
      same: true,
    })
  })

  it('names the differing hand-off ids without logging them', () => {
    const r = compareLocations(handoff(CART, ME, 1, 'a'), handoff(CART, '-', 1, 'a'))
    expect(r.same).toBe(false)
    if (r.same) return
    expect(r.detail).toBe(
      'ts=https://checkout.shop.in/c/* rs=https://checkout.shop.in/c/* ids=customer',
    )
    expect(r.detail).not.toContain(CART)
    expect(r.detail).not.toContain(ME)
  })

  it('shows plain paths and a missing plan location', () => {
    expect(compareLocations('/checkout/now?step=payment', '/checkout/thank-you/5?t=z')).toEqual({
      same: false,
      detail: 'ts=/checkout/now?step=payment rs=/checkout/thank-you/5?t=*',
    })
    expect(compareLocations('/', 42)).toEqual({ same: false, detail: 'ts=/ rs=' })
    expect(compareLocations(null, null)).toEqual({ same: true })
  })
})

describe('helpers', () => {
  it('loggedLocation hides the whole token', () => {
    expect(loggedLocation(`https://c.shop.in/c/${STORE}.${CART}.-.*?pay=velocity`)).toBe(
      'https://c.shop.in/c/*?pay=velocity',
    )
  })

  it('handoffPartsDiffering compares only two hand-offs', () => {
    const a = normaliseLocation(handoff(CART, ME, 1, 'a'))
    const b = normaliseLocation(handoff('0190bbbb-0000-7000-8000-000000000009', '-', 1, 'a'))
    expect(handoffPartsDiffering(a, b)).toBe('cart,customer')
    expect(handoffPartsDiffering(a, '/checkout/now')).toBe('')
  })
})
