import { type PaymentProvider, providersForBuyer, staffOnlyNow } from '@commerce/payments'
import { describe, expect, it, vi } from 'vitest'
import { type VelocityConfig, VelocityProvider } from '../src/velocity'

/** Made-up keys: never a real merchant's. The fetch throws: these checks never call Velocity. */
const config = (mode: 'test' | 'live'): VelocityConfig => ({
  merchantId: 'MID_TEST',
  apiKey: 'test-api-key',
  apiSecret: 'test-api-secret',
  webhookSecret: 'test-webhook-secret',
  emiType: 'pay_in_3',
  mode,
})

const noNetwork = vi.fn(async () => {
  throw new Error('no network in tests')
}) as unknown as typeof fetch

const velocity = (mode: 'test' | 'live') => new VelocityProvider(config(mode), noNetwork)

/** A gateway that never asked for staff only (Razorpay on its test keys today). */
const razorpayTest = { id: 'razorpay', mode: 'test' } as Pick<
  PaymentProvider,
  'id' | 'mode' | 'testStaffOnly'
>

describe('Velocity sandbox is staff only', () => {
  it('declares staff only, and is staff only on test keys', () => {
    expect(velocity('test').testStaffOnly).toBe(true)
    expect(staffOnlyNow(velocity('test'))).toBe(true)
  })

  it('live mode is offered to everyone, as before', () => {
    expect(staffOnlyNow(velocity('live'))).toBe(false)
    const live = velocity('live')
    expect(providersForBuyer([live], { staff: false })).toEqual([live])
  })

  it('a shopper never gets Velocity in sandbox; staff do', () => {
    const sandbox = velocity('test')
    expect(providersForBuyer([razorpayTest, sandbox], { staff: false })).toEqual([razorpayTest])
    expect(providersForBuyer([razorpayTest, sandbox], { staff: true })).toEqual([
      razorpayTest,
      sandbox,
    ])
  })

  it('a provider that did not ask for it keeps showing on test keys', () => {
    expect(staffOnlyNow(razorpayTest)).toBe(false)
  })

  it('never calls Velocity to decide', () => {
    providersForBuyer([velocity('test'), velocity('live')], { staff: false })
    expect(noNetwork).not.toHaveBeenCalled()
  })
})
