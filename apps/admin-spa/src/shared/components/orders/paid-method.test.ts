import { describe, expect, it } from 'vitest'
import {
  type OrderDetail,
  type OrderPayment,
  orderPaymentPill,
  paidMethod,
  sentFree,
} from './order-detail-types'

const pay = (provider: string, status: string) => ({ provider, status }) as unknown as OrderPayment

describe('paidMethod', () => {
  it('names the captured payment, not the method picked at checkout', () => {
    // #2475: chose UPI to your own ID, then paid by Razorpay on the second attempt.
    const order = {
      paymentMethod: 'manual',
      payments: [pay('manual', 'cancelled'), pay('razorpay', 'captured')],
    }
    expect(paidMethod(order)).toBe('razorpay')
  })

  it('falls back to the checkout method while nothing is captured', () => {
    expect(paidMethod({ paymentMethod: 'cod', payments: [pay('cod', 'pending')] })).toBe('cod')
    expect(paidMethod({ paymentMethod: null, payments: [] })).toBeNull()
  })
})

describe('a free replacement', () => {
  const free = { status: 'confirmed', totalPaise: 0, payments: [], refunds: [] }

  it('names no payment method and shows Paid in both places', () => {
    expect(sentFree(free)).toBe(true)
    expect(paidMethod({ ...free, paymentMethod: 'store_credit' })).toBeNull()
    expect(orderPaymentPill({ ...free, paymentStatus: 'paid' } as unknown as OrderDetail)).toBe(
      'captured',
    )
  })

  it('keeps Store credit on an order store credit really paid for', () => {
    const order = { paymentMethod: 'store_credit', totalPaise: 1_149_900, payments: [] }
    expect(paidMethod(order)).toBe('store_credit')
  })
})
