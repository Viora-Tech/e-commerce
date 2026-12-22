import type { CreatePaymentInput } from '@commerce/payments'
import { describe, expect, it } from 'vitest'
import { readVelocityMerchantOrderId, velocityMerchantOrderId, velocityMobile } from '../src/order'
import { velocitySessionsStatus } from '../src/status'

const base = {
  orderId: '0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0',
  amountPaise: 4999,
  currency: 'INR',
  customer: {},
} satisfies CreatePaymentInput

describe('merchant order id', () => {
  it('names the attempt and its amount, and reads back to the attempt key', () => {
    const id = velocityMerchantOrderId({
      ...base,
      orderNumber: 7,
      idempotencyKey: `${base.orderId}:3`,
    })
    expect(id).toBe('o7_0f1e2d3c4b5a69788796a5b4c3d2e1f0_3_4999')
    expect(readVelocityMerchantOrderId(id)).toEqual({
      idempotencyKey: `${base.orderId}:3`,
      amountPaise: 4999,
    })
  })

  it('a draft and a negative number stay letters, digits and _', () => {
    const id = velocityMerchantOrderId({ ...base, draftNumber: -12 })
    expect(id).toMatch(/^[A-Za-z0-9_]+$/)
    expect(readVelocityMerchantOrderId(id)?.idempotencyKey).toBe(`${base.orderId}:1`)
  })

  it("Velocity's own ids and junk are not ours", () => {
    expect(readVelocityMerchantOrderId('vel_8hs72hs')).toBeNull()
    expect(readVelocityMerchantOrderId('ORD123')).toBeNull()
    expect(readVelocityMerchantOrderId('o7_abc_1_100')).toBeNull()
  })
})

describe('mobile', () => {
  it('takes +91 and a leading 0 off; refuses anything not a 10-digit Indian mobile', () => {
    expect(velocityMobile('+91 98765 43210')).toBe('9876543210')
    expect(velocityMobile('09876543210')).toBe('9876543210')
    expect(velocityMobile('5876543210')).toBeNull()
    expect(velocityMobile(undefined)).toBeNull()
  })
})

describe('sessions status', () => {
  it('maps every documented session status', () => {
    const one = (status: string) => velocitySessionsStatus([{ session_uuid: 's', status }]).status
    expect(one('completed')).toBe('captured')
    expect(one('COMPLETED')).toBe('captured')
    expect(one('failed')).toBe('failed')
    expect(one('expired')).toBe('failed')
    for (const s of [
      'created',
      'initiated',
      'bureau_fetched',
      'eligible',
      'kyc_initiated',
      'payment_pending',
    ]) {
      expect(one(s)).toBe('pending')
    }
    expect(velocitySessionsStatus([]).status).toBe('pending')
  })
})
