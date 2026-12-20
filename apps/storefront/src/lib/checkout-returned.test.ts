import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import CheckoutReturned from '@/components/checkout/checkout-returned'
import { checkoutReturnedContent } from '@/data/checkout-returned'
import { openingPayment } from './checkout-pay'

const html = (why: 'declined' | 'checking', locale = 'en', phone: string | null = '9876543210') =>
  renderToStaticMarkup(
    createElement(CheckoutReturned, { returned: { provider: 'snapmint', why, locale }, phone }),
  )

describe('back at checkout from an unpaid payment', () => {
  it('names the gateway, says money comes back, and links WhatsApp', () => {
    const out = html('declined')
    expect(out).toContain('Your payment with Snapmint did not go through')
    expect(out).toContain(checkoutReturnedContent.money)
    expect(out).toContain('https://wa.me/919876543210')
    expect(html('declined', 'en', null)).not.toContain('wa.me')
  })

  it('asks not to pay twice while the gateway is still checking', () => {
    const out = html('checking')
    expect(out).toContain('please do not pay again')
    expect(out).not.toContain(checkoutReturnedContent.money)
  })

  it('reads in Hindi on a Hindi page', () => {
    expect(html('declined', 'hi')).toContain('पेमेंट नहीं हो पाया')
  })
})

describe('openingPayment', () => {
  const offered = ['snapmint', 'razorpay', 'cod']
  it('opens on another way to pay than the one that failed', () => {
    expect(openingPayment(null, 'snapmint', offered)).toBe('razorpay')
    expect(openingPayment(null, 'razorpay', ['razorpay', 'cashfree'])).toBe('cashfree')
    expect(openingPayment(null, 'snapmint', ['snapmint', 'cod'])).toBe('cod')
  })
  it('never moves a shopper to EMI or cash by itself: the gateway stays, to try again', () => {
    expect(openingPayment(null, 'razorpay', offered)).toBeNull()
  })
  it('keeps the usual default with nothing failed, or nothing else to offer', () => {
    expect(openingPayment(null, null, offered)).toBeNull()
    expect(openingPayment(null, 'snapmint', ['snapmint'])).toBeNull()
  })
  it('a plan just picked wins', () => {
    expect(openingPayment('snapmint', 'snapmint', offered)).toBe('snapmint')
  })
})
