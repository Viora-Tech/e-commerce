/** SOURCE OF TRUTH: tests for the shown total through `checkoutAction` — WHAT: the page's figures reach `placeOrderAndPay` untouched, and a total that went up comes back as a message with nothing redirected, announced or emptied / WHY: the form only stops a price rise if the action hands both over */
import { TotalWentUp } from '@commerce/core'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { placeOrderAndPay, clearCartId, afterOrderPlaced, redirectAfterCheckout } = vi.hoisted(() => ({
  placeOrderAndPay: vi.fn(),
  clearCartId: vi.fn(),
  afterOrderPlaced: vi.fn(),
  redirectAfterCheckout: vi.fn(),
}))
const line = { giftCard: false, requiresShipping: true }

vi.mock('@commerce/core', async (original) => ({
  ...(await original<typeof import('@commerce/core')>()),
  captureCartContact: vi.fn(),
  dropCartAdClick: vi.fn(),
  getCart: async () => ({ lines: [line] }),
  placeOrderAndPay,
  setCartAttribution: vi.fn(),
  setCartVisitor: vi.fn(),
}))
vi.mock('@commerce/core/pixels/server', () => ({
  collectorStore: async () => ({ installed: false }),
  FBC_COOKIE: '_fbc',
  FBP_COOKIE: '_fbp',
  syncCartMarketingConsent: vi.fn(),
}))
vi.mock('@commerce/config', async (original) => ({
  ...(await original<typeof import('@commerce/config')>()),
  settingsSecret: () => 'secret',
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => undefined }),
  headers: async () => new Headers({ 'x-market-own-countries': 'IN' }),
}))
vi.mock('next/server', () => ({ after: vi.fn() }))
vi.mock('./attribution-cookie', () => ({ readAttribution: async () => null }))
vi.mock('./buy-now-cookie', () => ({
  clearBuyNowCartId: vi.fn(),
  clearsOwnCart: () => true,
  readBuyNowCartId: async () => null,
}))
vi.mock('./cart-cookie', () => ({ clearCartId, readCartId: async () => 'c1' }))
vi.mock('./cart-drawer-data', () => ({ cartDrawerData: vi.fn() }))
vi.mock('./checkout-context', () => ({ checkoutCartId: async () => 'c1' }))
vi.mock('./checkout-redirect', () => ({ redirectAfterCheckout }))
vi.mock('./checkout-market', () => ({
  outsideMarket: () => false,
  ownCountries: () => ['IN'],
  ownCountriesOf: () => 'IN',
  sellsElsewhere: () => false,
}))
vi.mock('./checkout-unpaid-cap', () => ({
  checkoutDeviceId: async () => null,
  tooManyUnpaidFromIp: async () => false,
}))
vi.mock('./consent-cookie', () => ({ requestConsent: async () => ({ consent: null }) }))
vi.mock('./courier-connections', () => ({ openCheckoutCouriers: vi.fn() }))
vi.mock('./customer-session', () => ({ currentCustomer: async () => null }))
vi.mock('./db', () => ({ db: () => ({}) }))
vi.mock('./delivery-options', () => ({ cleanParcelKeys: vi.fn(), deliveryForOrder: vi.fn() }))
vi.mock('./discovery-events', () => ({ discoveryVisitor: async () => null }))
vi.mock('./inbox', () => ({ hasChatCookie: async () => false, postChatCartLine: vi.fn() }))
vi.mock('./market-catalog', () => ({ requestMarketId: async () => null }))
vi.mock('./market-pricing', () => ({ requestChargeCurrency: async () => null }))
vi.mock('./order-placed-extras', () => ({ afterOrderPlaced }))
vi.mock('./outbox', () => ({ nudgeOutbox: vi.fn() }))
vi.mock('./own-cart', () => ({ addToOwnCart: vi.fn() }))
vi.mock('./payments', () => ({
  storeCheckoutMethods: async () => [],
  storePaymentFallbacks: async () => [],
  storePaymentProviders: async () => [{ id: 'razorpay' }],
  storeUnavailableMethods: async () => [],
}))
vi.mock('./rate-limit', () => ({
  clientIp: () => '1.1.1.1',
  rateLimited: async () => ({ ok: true }),
}))
vi.mock('./request-store', () => ({ requestStoreId: async () => 's1' }))
vi.mock('./shipping', () => ({
  checkoutParcels: async () => [],
  estimateForPincode: async () => ({ ok: true, serviceable: true, codAvailable: true }),
  storeCourierQuoter: vi.fn(),
}))
vi.mock('./sign-in-methods', () => ({ storeSignIn: async () => ({ checkout: 'guest' }) }))
vi.mock('./store-context', () => ({
  inStore: (_: string, run: (tx: unknown) => unknown) => run({}),
}))

const { checkoutAction } = await import('./cart-actions')

const form = {
  name: 'Asha Verma',
  email: 'asha@example.com',
  phone: '9876543210',
  line1: '12 MG Road',
  line2: '',
  city: 'Bengaluru',
  stateCode: 'KA',
  pincode: '560001',
  payment: 'razorpay',
}
const shownTotal = { totalPaise: 900_000, payNowPaise: 900_000 }

beforeEach(() => vi.clearAllMocks())

describe('checkoutAction and the shown total', () => {
  it('hands the shown total over and returns the new one, placing nothing', async () => {
    const now = { totalPaise: 1_000_000, payNowPaise: 1_000_000 }
    placeOrderAndPay.mockRejectedValueOnce(new TotalWentUp(now, 'total'))
    expect(await checkoutAction({ ...form, shownTotal })).toEqual({
      error: 'The total changed to ₹10,000. Please check it and pay again.',
      newTotal: { ...now, payment: 'razorpay' },
    })
    expect(placeOrderAndPay.mock.calls[0]?.[2]).toMatchObject({ cartId: 'c1', shownTotal })
    for (const fn of [clearCartId, afterOrderPlaced, redirectAfterCheckout]) {
      expect(fn).not.toHaveBeenCalled()
    }
  })

  it('an older page without one places the order as before', async () => {
    placeOrderAndPay.mockResolvedValueOnce({ orderId: 'o1', replayed: false, keysRefused: false })
    await checkoutAction(form)
    expect(placeOrderAndPay.mock.calls[0]?.[2].shownTotal).toBeUndefined()
    expect(redirectAfterCheckout).toHaveBeenCalledOnce()
    expect(clearCartId).toHaveBeenCalledOnce()
  })
})
