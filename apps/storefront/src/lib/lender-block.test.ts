import { parseCheckoutSettings } from '@commerce/core/checkout-settings'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import PaymentMethods from '@/components/checkout/payment-methods'
import { lenderBlockContent, velocityBlockContent } from '@/data/checkout-lender'
import { checkoutTotals, recommendedMethodId } from './checkout-preview'
import { lenderBlockFor, lenderBlockNote, withLenderBlock } from './lender-block'
import type { CheckoutMethod } from './payments'

const methods: CheckoutMethod[] = [
  { id: 'snapmint', label: 'Snapmint' },
  { id: 'razorpay', label: 'Razorpay', methods: ['card'] },
]
const blocked = withLenderBlock(methods, 'snapmint', 'shopper')

describe('lenderBlockFor', () => {
  it("blocks Velocity outside the merchant's own limits, and only by its answer otherwise", () => {
    const own = { minPaise: 1_500_00, maxPaise: 50_000_00 }
    expect(lenderBlockFor(1_499_00, true, 'velocity', own)).toBe('amount')
    expect(lenderBlockFor(50_001_00, true, 'velocity', own)).toBe('amount')
    expect(lenderBlockFor(1_500_00, true, 'velocity', own)).toBeNull()
    expect(lenderBlockFor(5_00, true, 'velocity', { minPaise: null, maxPaise: null })).toBeNull()
    expect(lenderBlockFor(5_00, false, 'velocity')).toBe('shopper')
  })

  it('blocks only on a clear no, never while there is no answer', () => {
    expect(lenderBlockFor(500_00, false)).toBe('shopper')
    expect(lenderBlockFor(500_00, true)).toBeNull()
    expect(lenderBlockFor(500_00, undefined)).toBeNull()
  })

  it('blocks amounts outside ₹199 to ₹1,00,000, both ends allowed', () => {
    expect(lenderBlockFor(198_99, true)).toBe('amount')
    expect(lenderBlockFor(199_00, true)).toBeNull()
    expect(lenderBlockFor(1_00_000_00, true)).toBeNull()
    expect(lenderBlockFor(1_00_000_01, undefined)).toBe('amount')
  })
})

describe('Velocity', () => {
  it('has no amount limits: only its own answer blocks it', () => {
    expect(lenderBlockFor(1_00, undefined, 'velocity')).toBeNull()
    expect(lenderBlockFor(5_00_000_00, true, 'velocity')).toBeNull()
    expect(lenderBlockFor(500_00, false, 'velocity')).toBe('shopper')
  })

  it('says its own name on a blocked row', () => {
    expect(lenderBlockNote('velocity', 'shopper')).toBe(velocityBlockContent.shopper)
    expect(lenderBlockNote('snapmint', 'shopper')).toBe(lenderBlockContent.shopper)
  })
})

describe('a blocked lender at checkout', () => {
  const totals = (list: CheckoutMethod[]) =>
    checkoutTotals({
      cart: { id: 'c', subtotalPaise: 500_00, lines: [] } as never,
      methods: list,
      settings: parseCheckoutSettings(null),
      discountPaise: 0,
      shipping: null,
      rate: undefined,
      giftCards: [],
      picked: 'snapmint',
      pincode: '',
      laterPaise: 0,
    })

  it('stays on the list, and the pick moves to another way to pay', () => {
    expect(totals(methods).payment).toBe('snapmint')
    const t = totals(blocked)
    expect(t.offered.map((m) => m.id)).toContain('snapmint')
    expect(t.payment).toBe('razorpay')
  })

  it('never wears Recommended', () => {
    expect(recommendedMethodId(blocked, 'snapmint')).toBeNull()
  })

  it('says why on its row, which cannot be picked', () => {
    const html = renderToStaticMarkup(
      createElement(PaymentMethods, {
        methods: blocked,
        selected: 'razorpay',
        codBlocked: false,
        codNote: null,
        amountLabel: '₹500',
        recommendedId: null,
        onSelect: vi.fn(),
      }),
    )
    const row = html.split('data-method=').find((p) => p.startsWith('"snapmint"')) ?? ''
    expect(row).toContain(lenderBlockContent.shopper.replace("'", '&#x27;'))
    expect(row).toContain('disabled')
    expect(html.split('data-method="razorpay"')[1]).not.toContain('disabled')
  })
})
