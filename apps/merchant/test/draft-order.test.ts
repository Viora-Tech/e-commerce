import { describe, expect, it } from 'vitest'
import { NO_ADDRESS } from '../src/lib/draft-address'
import { deliveryCharge, reprice } from '../src/lib/draft-delivery'
import {
  addItem,
  type DraftForm,
  type DraftItem,
  draftBill,
  draftInput,
  EMPTY_FORM,
  formFromDraft,
  fromCustomer,
  nextStep,
  sameDraft,
  setQuantity,
  withContact,
} from '../src/lib/draft-form'
import { comingDay, holdUntil, liveHold } from '../src/lib/draft-hold'
import type { DraftDetail, ShippingQuote, ShippingRate } from '../src/lib/draft-types'

const item = (over: Partial<DraftItem> = {}): DraftItem => ({
  key: 'v1',
  name: 'ATK A9',
  imageUrl: null,
  pricePaise: 399900,
  stock: 6,
  giftCard: false,
  quantity: 1,
  custom: null,
  ...over,
})
const rate = (rateId: string, pricePaise: number): ShippingRate => ({
  rateId,
  name: rateId,
  zoneId: 'z',
  zoneName: 'India',
  minTransitDays: 2,
  maxTransitDays: 4,
  courier: null,
  pricePaise,
})
const RATES: ShippingQuote = { kind: 'rates', options: [rate('std', 0), rate('fast', 9900)] }
const ASKED = { ships: true, asked: true }
const ADDRESS = {
  ...NO_ADDRESS,
  name: 'Riya Sharma',
  line1: '14 Juhu Lane',
  city: 'Mumbai',
  stateCode: 'MH',
  pincode: '400058',
  phone: '9820000001',
}
const RIYA = {
  id: 'c1',
  name: 'Riya Sharma',
  email: 'riya@example.com',
  phone: '9820000001',
  orders: 4,
  spentPaise: 1999600,
}
const FULL: DraftForm = { ...EMPTY_FORM, items: [item()], customer: RIYA, address: ADDRESS }

describe('the items of a draft', () => {
  it('count up when added again and go when taken to nothing', () => {
    const two = addItem(addItem([], item()), item())
    expect(two).toHaveLength(1)
    expect(two[0]?.quantity).toBe(2)
    expect(setQuantity(two, 'v1', 0)).toEqual([])
    expect(setQuantity(two, 'v1', 5000)[0]?.quantity).toBe(999)
  })
})

describe('the delivery charge', () => {
  it('takes the cheapest rate, or the picked one while it is still offered', () => {
    expect(deliveryCharge({ kind: 'auto' }, RATES, ASKED)).toMatchObject({ paise: 0, name: 'std' })
    const fast = deliveryCharge({ kind: 'rate', rateId: 'fast' }, RATES, ASKED)
    expect(fast).toMatchObject({ state: 'ready', paise: 9900, rate: { rateId: 'fast' } })
    expect(fast.rate).not.toHaveProperty('pricePaise')
    expect(deliveryCharge({ kind: 'rate', rateId: 'gone' }, RATES, ASKED).name).toBe('std')
  })

  it('never reads as free while it is unknown', () => {
    const state = (q: ShippingQuote | 'failed' | undefined) =>
      deliveryCharge({ kind: 'auto' }, q, ASKED).state
    expect(state(undefined)).toBe('loading')
    expect(state('failed')).toBe('failed')
    expect(state({ kind: 'not_configured' })).toBe('ask')
    expect(state({ kind: 'none', courierUnavailable: false })).toBe('ask')
  })

  it('keeps a typed charge and prices a saved rate again after a change', () => {
    expect(reprice({ kind: 'saved', paise: 5000, rateId: null, name: null })).toEqual({
      kind: 'typed',
      paise: 5000,
    })
    expect(reprice({ kind: 'saved', paise: 5000, rateId: 'std', name: 'Std' })).toEqual({
      kind: 'rate',
      rateId: 'std',
    })
  })
})

describe('the bill', () => {
  const delivery = deliveryCharge({ kind: 'rate', rateId: 'fast' }, RATES, ASKED)

  it('takes an amount off, never more than the items', () => {
    const off = (paise: number) =>
      draftBill({ ...FULL, discount: { kind: 'amount', paise, label: '' } }, delivery, null)
    expect(off(20000).totalPaise).toBe(399900 - 20000 + 9900)
    expect(off(900000).totalPaise).toBe(9900)
  })

  it('counts a code only once the server has said yes, with its delivery', () => {
    const form: DraftForm = { ...FULL, discount: { kind: 'code', code: 'SHIP' } }
    expect(draftBill(form, delivery, null).totalPaise).toBe(409800)
    const yes = {
      ok: true as const,
      discountId: 'd',
      code: 'SHIP',
      label: 'Free shipping',
      amountPaise: 0,
      freeShipping: true,
      shippingPaise: 0,
    }
    expect(draftBill(form, delivery, yes).totalPaise).toBe(399900)
    const no = { ok: false as const, code: 'SHIP', reason: 'invalid' as const }
    expect(draftBill(form, delivery, no).totalPaise).toBe(409800)
    expect(nextStep(form, delivery, no)).toBe('code')
  })
})

describe('what comes first', () => {
  const ready = deliveryCharge({ kind: 'auto' }, RATES, ASKED)
  it('walks down the page', () => {
    expect(nextStep(EMPTY_FORM, ready, null)).toBe('items')
    expect(nextStep({ ...FULL, customer: null }, ready, null)).toBe('customer')
    expect(nextStep({ ...FULL, address: null }, ready, null)).toBe('address')
    expect(nextStep({ ...FULL, address: { ...ADDRESS, pincode: '40' } }, ready, null)).toBe(
      'address',
    )
    expect(nextStep(FULL, deliveryCharge({ kind: 'auto' }, undefined, ASKED), null)).toBe('wait')
    expect(nextStep(FULL, ready, null)).toBeNull()
  })
  it('asks no address for gift cards alone', () => {
    const items = [item({ giftCard: true })]
    const charge = deliveryCharge({ kind: 'auto' }, undefined, { ships: false, asked: false })
    expect(nextStep({ ...FULL, items, address: null }, charge, null)).toBeNull()
  })
})

const SAVED = {
  id: 'o1',
  customerId: 'c1',
  customer: { name: 'Riya Sharma' },
  email: 'riya@example.com',
  phone: '9820000001',
  shippingAddress: { ...ADDRESS, line2: null, country: 'IN' },
  shipping: null,
  shippingPaise: 5000,
  discountCode: null,
  discountPaise: 0,
  discountLabel: null,
  paymentMethod: 'manual',
  paymentTerms: 'fixed',
  paymentDueAt: new Date('2027-01-05T00:00:00Z'),
  lines: [
    {
      variantId: 'v1',
      title: 'ATK A9',
      variantTitle: 'Default',
      quantity: 1,
      unitPricePaise: 350000,
      giftCard: false,
      custom: false,
      gstRatePercent: 18,
      hsCode: null,
    },
    {
      variantId: 'hidden',
      title: 'Engraving',
      variantTitle: null,
      quantity: 2,
      unitPricePaise: 10000,
      giftCard: false,
      custom: true,
      gstRatePercent: 0,
      hsCode: '9988',
    },
  ],
} as unknown as DraftDetail

describe('a draft made on the web', () => {
  const form = formFromDraft(SAVED)
  const input = draftInput(form, deliveryCharge(form.delivery, undefined, ASKED))

  it('goes back with what the app does not show', () => {
    expect(input).toMatchObject({
      paymentMethod: 'manual',
      paymentTerms: 'fixed',
      paymentDueDate: '2027-01-05',
      shippingPaise: 5000,
      lines: [
        { variantId: 'v1', unitPricePaise: 350000 },
        { custom: { title: 'Engraving', taxable: false, hsCode: '9988' }, unitPricePaise: 10000 },
      ],
    })
    // Left out on purpose: the server keeps the billing, the rate, the note and the store credit.
    for (const key of [
      'billing',
      'billingSameAsShipping',
      'shippingRate',
      'note',
      'storeCreditPaise',
    ])
      expect(input).not.toHaveProperty(key)
  })

  it('is recognised after a lost answer, and only while nothing differs', () => {
    expect(sameDraft(SAVED, input)).toBe(true)
    expect(sameDraft(SAVED, { ...input, email: 'other@example.com' })).toBe(false)
    expect(sameDraft(SAVED, { ...input, lines: input.lines?.slice(1) })).toBe(false)
  })
})

describe('a picked customer', () => {
  const book = {
    id: 'a1',
    name: 'Riya',
    line1: '14 Juhu Lane',
    line2: null,
    city: 'Mumbai',
    stateCode: 'mh',
    pincode: '400058',
    phone: '9820000001',
    label: null,
    isDefault: true,
    isDefaultBilling: false,
    businessName: null,
    gstin: null,
  }
  const person = {
    id: 'c1',
    name: 'Riya',
    email: null,
    phone: null,
    phoneSuggestion: null,
    addresses: [book],
    defaultAddress: null,
  } as unknown as Parameters<typeof fromCustomer>[0]

  it('brings the address, and the address phone when they have none', () => {
    const got = fromCustomer(person)
    expect(got.address).toMatchObject({ stateCode: 'MH', pincode: '400058' })
    expect(got.customer?.phone).toBe('9820000001')
    expect(got.billing).toBeNull()
  })

  it('bills the company of a business customer', () => {
    const addresses = [{ ...book, businessName: 'Riya LLP', gstin: '27AAAAA0000A1Z5' }]
    expect(fromCustomer({ ...person, addresses }).billing).toMatchObject({
      businessName: 'Riya LLP',
      gstin: '27AAAAA0000A1Z5',
    })
  })
})

describe('a typed contact', () => {
  it('keeps the address for the same customer and drops it for somebody else', () => {
    const same = withContact(FULL, { ...RIYA, email: 'new@example.com' })
    expect(same.address).toEqual(ADDRESS)
    expect(same.dropStoreCredit).toBe(false)
    const other = withContact(FULL, { ...RIYA, id: null, name: 'Asha' })
    expect(other).toMatchObject({ address: null, billing: null, dropStoreCredit: true })
  })
})

describe('holding the items', () => {
  const now = new Date('2026-12-20T15:00:00Z') // 8:30 pm IST
  it('runs to 6 pm tomorrow in India', () => {
    expect(holdUntil(now).toISOString()).toBe('2026-12-21T12:30:00.000Z')
    expect(comingDay(holdUntil(now), now)).toBe('tomorrow')
    expect(comingDay(new Date('2026-12-24T12:30:00Z'), now)).toBe('later')
  })
  it('is off once its time has passed', () => {
    expect(liveHold('2026-12-20T10:00:00Z', now)).toBeNull()
    expect(liveHold(null, now)).toBeNull()
    expect(liveHold('2026-12-21 12:30:00+00', now)).not.toBeNull()
  })
})
