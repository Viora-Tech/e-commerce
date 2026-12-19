import { describe, expect, it } from 'vitest'
import { checkoutPhoneContent } from '@/data/checkout-phone'
import { checkoutPhoneContentHi } from '@/data/hi/checkout-phone'
import { parseDraft, serialiseDraft } from './checkout-draft'
import { prefillCheckout } from './checkout-form-state'
import { clock, codeTitle, moreWays, phoneCopy } from './checkout-phone-copy'
import {
  contactKeysWith,
  forNewNumber,
  holdsSavedAddress,
  keepInBrowser,
  orderWith,
  sameMobile,
  savedFields,
  withSaved,
} from './checkout-phone-state'
import { fieldOrder } from './checkout-validation'

const saved = savedFields(
  {
    name: 'Riya Sharma',
    line1: '14, 2nd Cross',
    line2: '',
    city: 'Bengaluru',
    stateCode: 'KA',
    pincode: '560038',
    email: 'riya@example.com',
  },
  'full',
)
const blank = { ...prefillCheckout(null, undefined), payment: 'cod', phone: '9876543210' }
const filled = withSaved(blank, saved)
const secrets = /Riya|2nd Cross|Bengaluru|560038|riya@|"KA"/

describe('the address a code brought', () => {
  it('fills the form, split names too, and keeps a typed email when the order had none', () => {
    expect(filled).toMatchObject({ line1: '14, 2nd Cross', email: 'riya@example.com' })
    expect(holdsSavedAddress(filled, saved)).toBe(true)
    expect(savedFields({ ...saved, name: 'Riya Rao Sharma' }, 'split')).toMatchObject({
      name: 'Riya Rao',
      lastName: 'Sharma',
    })
    expect(withSaved({ ...blank, email: 'a@b.co' }, { ...saved, email: '' }).email).toBe('a@b.co')
  })

  it('never reaches browser storage while untouched', () => {
    const kept = keepInBrowser(filled, saved)
    expect(kept.leftOut).toBe(true)
    const draft = serialiseDraft('c1', {
      form: kept.form,
      savedId: 'new',
      business: false,
      rateId: null,
      guest: false,
      phone: { passed: true, byEmail: false, leftOut: true },
    })
    expect(draft).not.toMatch(secrets)
    expect(parseDraft(draft, 'c1')?.phone).toEqual({ passed: true, byEmail: false, leftOut: true })
  })

  it('is kept like any typed address once corrected, without the old email', () => {
    const kept = keepInBrowser({ ...filled, line1: '15, 2nd Cross' }, saved)
    expect(kept).toMatchObject({ leftOut: false, form: { line1: '15, 2nd Cross', email: '' } })
  })

  it('goes when the number changes, even corrected; an address typed instead stays', () => {
    expect(JSON.stringify(forNewNumber({ ...filled, line1: 'x' }, saved, true))).not.toMatch(
      secrets,
    )
    const own = { ...filled, line1: 'My own', city: 'Pune', pincode: '411001', stateCode: 'MH' }
    expect(forNewNumber(own, saved, false)).toMatchObject({ line1: 'My own', name: '', email: '' })
  })
})

describe('the step off', () => {
  it('keeps the form, the fields and their order exactly as before', () => {
    expect(keepInBrowser(filled, null)).toEqual({ form: filled, leftOut: false })
    const keys = ['email', 'phone'] as const
    expect(contactKeysWith(false, keys)).toBe(keys)
    const order = fieldOrder(true)
    expect(orderWith(false, order)).toBe(order)
  })
  it('moves the email behind the address when on', () => {
    expect(contactKeysWith(true, ['email', 'phone'])).toEqual(['phone'])
    expect(orderWith(true, fieldOrder(true)).at(-1)).toBe('email')
    expect(orderWith(true, fieldOrder(true))[0]).toBe('phone')
  })
})

describe('numbers and words', () => {
  it('knows the same mobile however it is written', () => {
    expect(sameMobile('+91 98765 43210', '9876543210')).toBe(true)
    expect(sameMobile('9876543210', '9876543211')).toBe(false)
    expect(sameMobile('98765', '98765')).toBe(false)
  })
  it('offers the other way first, all of them when a code failed, none when locked', () => {
    const both = ['whatsapp', 'sms'] as const
    const sent = { kind: 'sent', method: 'whatsapp' } as const
    expect(moreWays(both, sent, null)).toEqual(['sms'])
    expect(moreWays(['whatsapp'], sent, null)).toEqual(['whatsapp'])
    expect(moreWays(both, sent, 'wrong')).toEqual(['whatsapp', 'sms'])
    expect(moreWays(both, { kind: 'failed' }, null)).toEqual(['whatsapp', 'sms'])
    expect(moreWays(both, sent, 'locked')).toEqual([])
    expect(codeTitle(checkoutPhoneContent, sent, null)).toBe('We sent a code on WhatsApp')
    expect(codeTitle(checkoutPhoneContent, { kind: 'failed' }, null)).toBe(
      'We could not send a code',
    )
    expect(clock(14)).toBe('0:14')
  })
  it('reads Hindi on a Hindi page, with every line there', () => {
    expect(phoneCopy('hi')).toBe(checkoutPhoneContentHi)
    expect(phoneCopy('en')).toBe(checkoutPhoneContent)
    expect(Object.keys(checkoutPhoneContentHi.code)).toEqual(Object.keys(checkoutPhoneContent.code))
  })
})
