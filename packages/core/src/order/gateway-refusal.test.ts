import { describe, expect, it } from 'bun:test'
import { gatewayRefusal } from './refund'

describe('gatewayRefusal (#1968)', () => {
  it("uses Razorpay's own description", () => {
    const err = { statusCode: 400, error: { code: 'BAD_REQUEST_ERROR', description: 'Your account does not have enough balance to carry out the refund operation' } }
    expect(gatewayRefusal('razorpay', err)).toBe(
      'Razorpay refused the refund: Your account does not have enough balance to carry out the refund operation.',
    )
  })
  it('falls back to an Error message, then to a plain sentence', () => {
    expect(gatewayRefusal('cashfree', new Error('Timed out.'))).toBe('Cashfree refused the refund: Timed out.')
    expect(gatewayRefusal('razorpay', {})).toBe('Razorpay refused the refund. Try again, or choose Refund: Later.')
  })
})
