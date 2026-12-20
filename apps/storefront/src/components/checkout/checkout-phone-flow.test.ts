// @vitest-environment jsdom
import type { CartView, CheckoutLook } from '@commerce/core'
import { defaultCheckoutSettings } from '@commerce/core/checkout-settings'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CheckoutPhoneSetup } from '@/lib/checkout-phone-result'

/* The phone code step clicked through in a browser-like page, with the server's answers faked. */
const m = vi.hoisted(() => ({
  ask: vi.fn(),
  check: vi.fn(),
  forget: vi.fn(),
  capture: vi.fn(),
  place: vi.fn(),
}))
vi.mock('next/navigation', () => ({
  usePathname: () => '/checkout',
  useRouter: () => ({ refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(window.location.search),
}))
vi.mock('@/lib/checkout-phone-actions', () => ({
  requestCheckoutCodeAction: m.ask,
  verifyCheckoutCodeAction: m.check,
  forgetCheckoutPhoneAction: m.forget,
}))
vi.mock('@/lib/cart-actions', () => ({ captureContactAction: m.capture, checkoutAction: vi.fn() }))
vi.mock('@/lib/shipping-actions', () => ({
  checkoutShippingAction: vi.fn(async () => {
    throw new Error('offline')
  }),
}))
vi.mock('@/lib/discount-actions', () => ({
  applyDiscountAction: vi.fn(),
  removeDiscountAction: vi.fn(),
}))
vi.mock('@/lib/gift-card-actions', () => ({ checkGiftCardAction: vi.fn() }))
vi.mock('@/lib/pincode-actions', () => ({ lookupPincodeAction: m.place }))
vi.mock('@/lib/account-actions', () => ({
  requestCodeAction: vi.fn(),
  verifyCodeAction: vi.fn(),
  saveAddressAction: vi.fn(),
  deleteAddressAction: vi.fn(),
}))
vi.mock('@/lib/privacy-actions', () => ({
  requestPhoneCodeAction: vi.fn(),
  verifyPhoneCodeAction: vi.fn(),
}))
vi.mock('@/lib/login-actions', () => ({}))
const { default: CheckoutForm } = await import('./checkout-form')

const cart = {
  id: 'c1',
  status: 'open',
  itemCount: 1,
  subtotalPaise: 749_900,
  discountCode: null,
  lines: [
    {
      id: 'l1',
      variantId: 'v1',
      productHandle: 'mouse',
      productTitle: 'Mouse',
      variantTitle: 'Black',
      quantity: 1,
      unitPricePaise: 749_900,
      linePaise: 749_900,
      available: 10,
      imageUrl: null,
      giftCard: false,
      requiresShipping: true,
      preorder: false,
    },
  ],
} as CartView
const look: CheckoutLook = {
  branding: defaultCheckoutSettings.branding,
  storeName: 'Waimers',
  logoUrl: null,
  contactPhone: null,
}
const saved = {
  name: 'Riya Sharma',
  line1: '14, 2nd Cross',
  line2: 'Indiranagar',
  city: 'Bengaluru',
  stateCode: 'KA',
  pincode: '560038',
  email: 'riya@example.com',
}
const PHONE = '9876543210'
const secrets = /Riya|2nd Cross|Bengaluru|560038|riya@/

let root: Root
let host: HTMLElement
const open = async (over: Partial<CheckoutPhoneSetup> = {}) => {
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  await act(async () => {
    root.render(
      createElement(CheckoutForm, {
        cart,
        methods: [{ id: 'cod', label: 'Cash on delivery' }],
        discount: null,
        settings: defaultCheckoutSettings,
        look,
        phoneCode: {
          methods: ['whatsapp', 'sms'],
          waitSeconds: 20,
          locale: 'en',
          verified: null,
          ...over,
        },
      }),
    )
  })
}
const close = async () => {
  await act(async () => root.unmount())
  host.remove()
}
const section = (id: string) => document.getElementById(`checkout-section-${id}`) as HTMLElement
const shows = (id: string) => !section(id).className.split(' ').includes('hidden')
const field = (id: string) => document.getElementById(id) as HTMLInputElement
const type = (id: string, value: string) =>
  act(async () => {
    const el = field(id)
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(el, value)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })
const button = (text: string) =>
  [...document.querySelectorAll('button')].find((b) => b.textContent?.includes(text))
const press = (text: string) =>
  act(async () => {
    const b = button(text)
    if (!b) throw new Error(`no button "${text}"`)
    if (b.type === 'submit')
      b.form?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    else b.click()
  })
const stored = () => JSON.stringify({ ...sessionStorage }) + JSON.stringify({ ...localStorage })
const toCode = async () => {
  await type('checkout-phone', PHONE)
  await press('Continue')
}
const CODE = 'checkout-phone-code'

beforeAll(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }))
  window.scrollTo = () => undefined
  Element.prototype.scrollIntoView = () => undefined
  document.elementFromPoint = () => null
})
beforeEach(() => {
  vi.resetAllMocks()
  sessionStorage.clear()
  localStorage.clear()
  window.history.replaceState(null, '', '/checkout')
  m.ask.mockResolvedValue({ kind: 'sent', method: 'whatsapp' })
  m.check.mockResolvedValue({ ok: true, saved })
  m.forget.mockResolvedValue(undefined)
  m.place.mockResolvedValue(null)
})
afterEach(close)

describe('the checkout phone code', () => {
  it('fills in the last address after the sixth digit, and keeps it out of the browser', async () => {
    await open()
    await toCode()
    expect(m.capture).toHaveBeenCalledWith(expect.objectContaining({ phone: PHONE }))
    expect(m.ask).toHaveBeenCalledWith(PHONE, 'whatsapp')
    expect(section('contact').textContent).toContain('We sent a code on WhatsApp')
    expect(section('contact').textContent).toContain('+91 98765 43210')
    expect(button('Send by SMS instead')?.disabled).toBe(true)
    expect(button('Check code')?.disabled).toBe(true)
    await type(CODE, '123456')
    expect(m.check).toHaveBeenCalledTimes(1)
    expect(shows('address')).toBe(true)
    expect(section('address').textContent).toContain('Deliver to this address?')
    expect(section('address').textContent).toContain('Riya Sharma')
    expect(field('checkout-email').value).toBe('riya@example.com')
    expect(button('Deliver here')).toBeTruthy()
    expect(stored()).not.toMatch(secrets)
  })

  it('goes to the empty form when the shop has no address for the number', async () => {
    m.check.mockResolvedValue({ ok: true, saved: null })
    await open()
    await toCode()
    await type(CODE, '123456')
    expect(section('address').textContent).toContain('Where should we deliver?')
    expect(field('checkout-pincode').value).toBe('')
    expect(field('checkout-phone').value).toBe(PHONE)
  })

  it('lets anyone go on without a code, whatever went wrong', async () => {
    await open()
    await toCode()
    await press('Continue without a code')
    expect(shows('address')).toBe(true)
    expect(m.check).not.toHaveBeenCalled()
    await close()
    sessionStorage.clear()
    window.history.replaceState(null, '', '/checkout')
    m.ask.mockResolvedValue({ kind: 'failed' })
    await open()
    await toCode()
    expect(section('contact').textContent).toContain('We could not send a code')
    expect(button('Check code')).toBeUndefined()
    await press('Continue without a code')
    expect(shows('address')).toBe(true)
  })

  it('says a wrong code is wrong, and stops checking after too many', async () => {
    m.check.mockResolvedValue({ ok: false, reason: 'wrong' })
    await open()
    await toCode()
    await type(CODE, '111111')
    expect(shows('contact')).toBe(true)
    expect(section('contact').textContent).toContain('This code is wrong or has expired')
    expect(field(CODE).getAttribute('aria-invalid')).toBe('true')
    m.check.mockResolvedValue({ ok: false, reason: 'locked' })
    await type(CODE, '11111')
    await type(CODE, '111112')
    expect(section('contact').textContent).toContain('Too many wrong codes')
    expect(document.getElementById(CODE)).toBeNull()
    await press('Continue without a code')
    expect(shows('address')).toBe(true)
  })

  it('drops the check, the address and the email when the number is edited', async () => {
    await open()
    await toCode()
    await type(CODE, '123456')
    await press('Back to Contact')
    expect(shows('contact')).toBe(true)
    await type('checkout-phone', '9876543211')
    expect(m.forget).toHaveBeenCalled()
    expect(field('checkout-email').value).toBe('')
    expect(field('checkout-line1').value).toBe('')
    expect(document.body.textContent).not.toMatch(secrets)
    await press('Continue')
    expect(m.ask).toHaveBeenLastCalledWith('9876543211', 'whatsapp')
  })

  it('ignores the answer for a number changed while its code was going out', async () => {
    let answer: (a: unknown) => void = () => undefined
    m.ask.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    await open()
    await toCode()
    await type('checkout-phone', '9876543211')
    await act(async () => answer({ kind: 'sent', method: 'whatsapp' }))
    expect(document.getElementById(CODE)).toBeNull()
    expect(section('contact').textContent).toContain('Your mobile number')
  })

  it('does not ask again for a number already checked', async () => {
    await open()
    await toCode()
    await type(CODE, '123456')
    await press('Back to Contact')
    await press('Continue')
    expect(m.ask).toHaveBeenCalledTimes(1)
    expect(shows('address')).toBe(true)
    expect(section('address').textContent).toContain('Riya Sharma')
  })

  it('opens the form for the pencil and for another address, with a way back', async () => {
    await open()
    await toCode()
    await type(CODE, '123456')
    await press('Change address')
    expect(field('checkout-line1').value).toBe('')
    await press('Use the address from your last order')
    expect(section('address').textContent).toContain('Deliver to this address?')
    await act(async () =>
      (document.querySelector('[aria-label^="Edit the address"]') as HTMLButtonElement).click(),
    )
    expect(field('checkout-line1').value).toBe('14, 2nd Cross')
  })

  it('has the address again after a reload from the server, not from the browser', async () => {
    await open()
    await toCode()
    await type(CODE, '123456')
    await close()
    await open({ verified: { mobile: PHONE, saved } })
    expect(shows('address')).toBe(true)
    expect(section('address').textContent).toContain('Riya Sharma')
    await close()
    // The hour is over: the same reload shows the empty form.
    await open()
    expect(section('address').textContent).not.toMatch(secrets)
  })

  it('offers the ordinary contact fields to someone without an Indian number, and back', async () => {
    await open()
    await press('Use email instead')
    expect(section('contact').contains(field('checkout-email'))).toBe(true)
    await press('Use your mobile number instead')
    expect(section('address').contains(field('checkout-email'))).toBe(true)
    expect(section('contact').textContent).toContain('Your mobile number')
  })
})

describe('Enter on the address while the PIN code is being looked up', () => {
  const PLACE = { city: 'Bengaluru', stateCode: 'KA' }
  type Answer = (place: typeof PLACE | null) => void
  let answers: Answer[]
  const answer = (at: number, place: typeof PLACE | null) => act(async () => answers[at]?.(place))
  const enter = () =>
    act(async () => {
      field('checkout-pincode').form?.dispatchEvent(
        new Event('submit', { bubbles: true, cancelable: true }),
      )
    })
  const toAddress = async () => {
    answers = []
    m.place.mockImplementation(() => new Promise((resolve) => answers.push(resolve)))
    await open()
    await toCode()
    await press('Continue without a code')
    await type('checkout-email', 'riya@example.com')
    await type('checkout-name', 'Riya Sharma')
    await type('checkout-line1', '14, 2nd Cross')
    await type('checkout-pincode', '560038')
  }

  it('goes on once, when the city and state have landed', async () => {
    await toAddress()
    const pushed = vi.spyOn(window.history, 'pushState')
    await enter()
    await enter()
    expect(shows('address')).toBe(true)
    // The city is on its way, so it is not called missing.
    expect(field('checkout-city').getAttribute('aria-invalid')).not.toBe('true')
    await answer(0, PLACE)
    expect(field('checkout-city').value).toBe('Bengaluru')
    expect(shows('address')).toBe(false)
    expect(shows('shipping')).toBe(true)
    expect(pushed).toHaveBeenCalledTimes(1)
    pushed.mockRestore()
  })

  it('stays when the PIN code was changed meanwhile, until Enter is pressed again', async () => {
    await toAddress()
    await enter()
    await type('checkout-pincode', '560001')
    await answer(0, PLACE)
    expect(field('checkout-city').value).toBe('')
    await answer(1, PLACE)
    expect(field('checkout-city').value).toBe('Bengaluru')
    expect(shows('address')).toBe(true)
    await enter()
    expect(shows('shipping')).toBe(true)
  })

  it('stays when another field was changed meanwhile', async () => {
    await toAddress()
    await enter()
    await type('checkout-line1', '14, 2nd Cross, near')
    await answer(0, PLACE)
    expect(shows('address')).toBe(true)
  })

  it('points at a wrong field at once, and does not go on later', async () => {
    await toAddress()
    await type('checkout-line1', '')
    await enter()
    expect(field('checkout-line1').getAttribute('aria-invalid')).toBe('true')
    await answer(0, PLACE)
    expect(shows('address')).toBe(true)
  })

  it.each(['unknown', 'offline'])('asks for the city when the PIN code is %s', async (why) => {
    await toAddress()
    if (why === 'offline') {
      m.place.mockRejectedValue(new Error('offline'))
      await type('checkout-pincode', '560001')
      await enter()
    } else {
      await enter()
      await answer(0, null)
    }
    expect(shows('address')).toBe(true)
    expect(field('checkout-city').getAttribute('aria-invalid')).toBe('true')
  })

  it('does not go on by itself when nothing was pressed', async () => {
    await toAddress()
    await answer(0, PLACE)
    expect(shows('address')).toBe(true)
  })
})
