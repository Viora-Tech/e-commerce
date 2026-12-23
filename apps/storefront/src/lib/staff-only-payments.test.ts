/**
 * Velocity on its Sandbox keys is staff only: a shopper's checkout neither lists it nor finds it
 * to pay with (`checkoutAction` refuses it then), staff do, and a payment already started is still
 * answered. Live mode is offered to everyone, as before. Made-up keys; Velocity is never called.
 */
import { PaymentRegistry } from '@commerce/payments'
import { describe, expect, it, vi } from 'vitest'
import { velocityFactory } from '../../../../packages/payments-velocity/src/velocity'

vi.mock('@commerce/config', () => ({ settingsSecret: () => 'secret-secret-secret' }))
vi.mock('@commerce/core/registries', () => ({
  registriesForStore: async () => ({ payments: new PaymentRegistry().register(velocityFactory) }),
}))

const { storePaymentProviders, storeStartedPaymentProviders } = await import('./payments')

const keys = (mode: 'test' | 'live') => ({
  merchantId: 'MID_TEST',
  apiKey: 'test-api-key',
  apiSecret: 'test-api-secret',
  webhookSecret: 'test-webhook-secret',
  emiType: 'pay_in_3',
  mode,
})
const tx = (mode: 'test' | 'live') =>
  ({
    select: () => ({
      from: () => ({
        where: async () => [
          { payments: { enabled: ['velocity'], providers: { velocity: keys(mode) } } },
        ],
      }),
    }),
  }) as never

const ids = (ps: { id: string }[]) => ps.map((p) => p.id)

describe('Velocity Sandbox: only staff', () => {
  it('a shopper never gets it, by default or said outright', async () => {
    expect(await storePaymentProviders(tx('test'), 's')).toEqual([])
    expect(await storePaymentProviders(tx('test'), 's', { staff: false })).toEqual([])
  })

  it('staff signed in with "Sign in as customer" get it', async () => {
    expect(ids(await storePaymentProviders(tx('test'), 's', { staff: true }))).toEqual(['velocity'])
  })

  it('a payment already started is still answered (return, webhook, status checks)', async () => {
    expect(ids(await storeStartedPaymentProviders(tx('test'), 's'))).toEqual(['velocity'])
  })

  it('live mode is unchanged: everyone gets it', async () => {
    expect(ids(await storePaymentProviders(tx('live'), 's'))).toEqual(['velocity'])
    expect(ids(await storePaymentProviders(tx('live'), 's', { staff: true }))).toEqual(['velocity'])
  })

  it('an order paid through the Sandbox is a test order (placeOrder reads the mode)', async () => {
    const [p] = await storePaymentProviders(tx('test'), 's', { staff: true })
    expect(p?.mode).toBe('test')
  })
})
