import { normaliseMobile } from '@commerce/core/account-patterns'
import { describe, expect, it } from 'vitest'
import { type CheckoutDraft, parseDraft, serialiseDraft } from './checkout-draft'

const draft: CheckoutDraft = {
  form: {
    name: 'Asha Verma',
    email: 'asha@example.com',
    phone: '+919876543210',
    line1: '14 Rajpath Colony',
    line2: '',
    city: 'Jaipur',
    stateCode: 'RJ',
    pincode: '302001',
    countryCode: 'IN',
    payment: 'razorpay',
    gstin: '',
    businessName: '',
    note: '',
    label: 'home',
  },
  savedId: 'new',
  business: false,
  rateId: 'rate_express',
  guest: true,
}

describe('checkout draft', () => {
  it('round-trips for the same cart', () => {
    expect(parseDraft(serialiseDraft('cart_1', draft), 'cart_1')).toEqual(draft)
  })

  it('ignores another cart, junk and missing storage', () => {
    expect(parseDraft(serialiseDraft('cart_1', draft), 'cart_2')).toBeNull()
    expect(parseDraft('{not json', 'cart_1')).toBeNull()
    expect(parseDraft('null', 'cart_1')).toBeNull()
    expect(parseDraft(null, 'cart_1')).toBeNull()
  })

  it('rejects a draft with a missing or wrong-typed field', () => {
    const raw = JSON.parse(serialiseDraft('cart_1', draft))
    expect(parseDraft(JSON.stringify({ ...raw, form: { ...raw.form, city: 4 } }), 'cart_1')).toBe(
      null,
    )
    expect(parseDraft(JSON.stringify({ ...raw, business: 'yes' }), 'cart_1')).toBeNull()
    expect(
      parseDraft(
        JSON.stringify({ ...raw, form: { ...raw.form, note: 'x'.repeat(5000) } }),
        'cart_1',
      ),
    ).toBeNull()
  })

  it('drops keys it does not know', () => {
    const raw = JSON.parse(serialiseDraft('cart_1', draft))
    const parsed = parseDraft(
      JSON.stringify({ ...raw, form: { ...raw.form, isAdmin: true } }),
      'cart_1',
    )
    expect(parsed?.form).not.toHaveProperty('isAdmin')
  })
})

// #926: the phone a reload restores is exactly what was typed, and still reads as the same mobile.
describe('checkout draft phone', () => {
  it.each(['9999999999', '+919999999999', '09999999999', '+91 99999 99999', '99999-99999'])(
    'keeps %s as typed and as the same ten digits',
    (phone) => {
      const restored = parseDraft(
        serialiseDraft('cart_1', { ...draft, form: { ...draft.form, phone } }),
        'cart_1',
      )
      expect(restored?.form.phone).toBe(phone)
      expect(normaliseMobile(restored?.form.phone ?? '')).toBe('9999999999')
    },
  )
})
