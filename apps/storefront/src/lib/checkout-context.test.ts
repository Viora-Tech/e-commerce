import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('./checkout-session', () => ({ readCheckoutSession: vi.fn() }))
vi.mock('./cart-cookie', () => ({ readCartId: vi.fn() }))
vi.mock('./buy-now-cookie', () => ({ readBuyNowCartId: vi.fn() }))
vi.mock('next/headers', () => ({ headers: vi.fn() }))

import { headers } from 'next/headers'
import { readBuyNowCartId } from './buy-now-cookie'
import { readCartId } from './cart-cookie'
import { checkoutCartId, checkoutContext } from './checkout-context'
import { readCheckoutSession } from './checkout-session'

const session = vi.mocked(readCheckoutSession)
const cookie = vi.mocked(readCartId)
const hdrs = vi.mocked(headers)
const buyNow = vi.mocked(readBuyNowCartId)

const headerStore = (storeId: string | null) =>
  hdrs.mockResolvedValue({ get: (k: string) => (k === 'x-store-id' ? storeId : null) } as never)

beforeEach(() => {
  vi.resetAllMocks()
})

describe('checkoutContext', () => {
  it('uses the checkout session when present (checkout origin)', async () => {
    session.mockResolvedValue({ storeId: 's1', cartId: 'c1', customerId: null })
    expect(await checkoutContext()).toEqual({ storeId: 's1', cartId: 'c1' })
  })

  it('falls back to the proxy header store and cart cookie (store origin)', async () => {
    session.mockResolvedValue(null)
    headerStore('s2')
    cookie.mockResolvedValue('c2')
    expect(await checkoutContext()).toEqual({ storeId: 's2', cartId: 'c2' })
  })

  it('is null when there is neither a session nor a cart', async () => {
    session.mockResolvedValue(null)
    headerStore('s3')
    cookie.mockResolvedValue(null)
    expect(await checkoutContext()).toBeNull()
  })
})

describe('checkoutCartId', () => {
  it('prefers the session cart, else the cookie', async () => {
    session.mockResolvedValue({ storeId: 's', cartId: 'from-session', customerId: null })
    cookie.mockResolvedValue('from-cookie')
    expect(await checkoutCartId()).toBe('from-session')

    session.mockResolvedValue(null)
    expect(await checkoutCartId()).toBe('from-cookie')
  })

  it('takes Buy it now’s own cart first, on /checkout/now only (the real cart is left alone)', async () => {
    buyNow.mockResolvedValue('buy-now-cart')
    session.mockResolvedValue(null)
    cookie.mockResolvedValue('real-cart')
    expect(await checkoutCartId()).toBe('buy-now-cart')

    buyNow.mockResolvedValue(null)
    expect(await checkoutCartId()).toBe('real-cart')
  })
})

describe('checkoutContext with Buy it now', () => {
  it('names the Buy it now cart in the store the proxy resolved', async () => {
    buyNow.mockResolvedValue('buy-now-cart')
    headerStore('s4')
    expect(await checkoutContext()).toEqual({ storeId: 's4', cartId: 'buy-now-cart' })
  })
})
