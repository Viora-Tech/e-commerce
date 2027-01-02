import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { checkoutOrigin, storefrontOrigin, unpaidCheckoutAttempt } from '@commerce/core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { checkoutHandoffTarget } from '../checkout-handoff'
import { parseCheckoutPay } from '../checkout-pay'

/*
 * The step 9 Rust plans' DB-free parity set: the same cases the Rust tests read
 * (apps/storefront-rs/src/actions/checkout/routes_parity.json, back_start.rs `parity_*`), run
 * here through the TypeScript functions Rust copies. Both sides must give the fixture's answer.
 */

type Fixture = {
  secret: string
  nowMs: number
  store: string
  origins: {
    primary: string | null
    subdomain: string | null
    fallback: string
    store: string
    checkout: string
  }[]
  handoff: {
    cart: string | null
    customer: string | null
    storeOrigin: string
    checkoutOrigin: string
    pay: string | null
    buyNow: boolean
    target: string
  }[]
  unpaid: {
    name: string
    order: {
      cartId: string | null
      status: string
      draftSource: 'checkout' | 'staff' | null
      draftExpired: boolean
      checkoutPaid: boolean
      fulfillmentStatus: string
    }
    pays: { provider: string; status: string; purpose: string }[]
    latest: number | null
  }[]
}

const fixture = JSON.parse(
  readFileSync(
    fileURLToPath(
      new URL('../../../../storefront-rs/src/actions/checkout/routes_parity.json', import.meta.url),
    ),
    'utf8',
  ),
) as Fixture

afterEach(() => {
  vi.useRealTimers()
})

describe('routes parity: origins', () => {
  it.each(fixture.origins)('$primary / $subdomain / $fallback', (c) => {
    expect(storefrontOrigin(c.primary, c.fallback)).toBe(c.store)
    expect(checkoutOrigin(c.primary, c.subdomain, c.fallback)).toBe(c.checkout)
  })
})

describe('routes parity: checkoutHandoffTarget', () => {
  it.each(fixture.handoff)('$target', (c) => {
    vi.useFakeTimers()
    vi.setSystemTime(fixture.nowMs)
    expect(
      checkoutHandoffTarget({
        storeId: fixture.store,
        cartId: c.cart,
        customerId: c.customer,
        checkoutOrigin: c.checkoutOrigin,
        storeOrigin: c.storeOrigin,
        secret: fixture.secret,
        pay: parseCheckoutPay(c.pay),
        buyNow: c.buyNow,
      }),
    ).toBe(c.target)
  })
})

describe('routes parity: unpaidCheckoutAttempt', () => {
  it.each(fixture.unpaid)('$name', (c) => {
    const o = {
      cartId: c.order.cartId,
      status: c.order.status,
      draftSource: c.order.draftSource,
      draftExpiredAt: c.order.draftExpired ? new Date(0) : null,
      checkoutPaidAt: c.order.checkoutPaid ? new Date(0) : null,
      fulfillmentStatus: c.order.fulfillmentStatus,
    }
    type Args = Parameters<typeof unpaidCheckoutAttempt>
    const pays = c.pays.map((p) => ({ ...p, error: null })) as unknown as Args[1]
    const latest = unpaidCheckoutAttempt(o as Args[0], pays)
    expect(latest ? pays.indexOf(latest) : null).toBe(c.latest)
  })
})
