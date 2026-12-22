/** SOURCE OF TRUTH: the pure return rules — which rule a product follows, the refund fee maths, "review every request", the unboxing video and old saved policies still parsing */
import { describe, expect, it } from 'vitest'
import {
  aftercareRuleFor,
  defaultReturnPolicy,
  parseReturnPolicy,
  qualifiesForAutoApprove,
  refundFeeFor,
  type WarrantyRuleRow,
  warrantyFor,
} from './policy'
import { needsUnboxingVideo } from './request-rules'

const rule = (r: Partial<WarrantyRuleRow> & Pick<WarrantyRuleRow, 'kind'>): WarrantyRuleRow => ({
  brand: null,
  productId: null,
  collectionId: null,
  length: 12,
  unit: 'months',
  askSerial: false,
  refundAllowed: true,
  exchangeAllowed: true,
  ...r,
})

describe('aftercareRuleFor', () => {
  const defaults = { warranty: defaultReturnPolicy.warranty, exchanges: true }
  const list = [
    rule({ id: 'b', kind: 'brand', brand: 'Wooting', length: 2, unit: 'years' }),
    rule({ id: 'c', kind: 'collection', collectionId: 'pads', length: 0, unit: null }),
    rule({ id: 'c2', kind: 'collection', collectionId: 'sale', refundAllowed: false }),
    rule({ id: 'p', kind: 'product', productId: 'p1', exchangeAllowed: false, length: 6 }),
  ]

  it('takes the product rule first, then a collection, then the brand, then the defaults', () => {
    const item = { productId: 'p1', brand: 'Wooting', collectionIds: ['pads'] }
    expect(aftercareRuleFor(defaults, list, item)).toMatchObject({
      from: 'product',
      ruleId: 'p',
      exchange: false,
      refund: true,
      term: { length: 6, unit: 'months' },
    })
    expect(aftercareRuleFor(defaults, list, { ...item, productId: 'p2' })).toMatchObject({
      from: 'collection',
      ruleId: 'c',
      term: null,
    })
    expect(
      aftercareRuleFor(defaults, list, { productId: 'p2', brand: 'wooting ', collectionIds: [] }),
    ).toMatchObject({ from: 'brand', ruleId: 'b', term: { length: 2, unit: 'years' } })
    expect(aftercareRuleFor(defaults, list, { productId: 'p2', brand: null })).toEqual({
      refund: true,
      exchange: true,
      term: { length: 12, unit: 'months' },
      askSerial: true,
      from: 'usual',
      ruleId: null,
    })
  })

  it('the older collection rule wins when a product is in two', () => {
    const item = { productId: 'p9', brand: null, collectionIds: ['sale', 'pads'] }
    expect(aftercareRuleFor(defaults, list, item).ruleId).toBe('c')
    expect(aftercareRuleFor(defaults, list, { ...item, collectionIds: ['sale'] })).toMatchObject({
      refund: false,
      exchange: true,
    })
  })

  it('no exchange anywhere while the shop takes no exchanges', () => {
    const off = { ...defaults, exchanges: false }
    expect(aftercareRuleFor(off, list, { productId: 'x', brand: null }).exchange).toBe(false)
    expect(aftercareRuleFor(off, list, { productId: 'x', brand: 'Wooting' }).exchange).toBe(false)
  })

  it('a length of 0 is no warranty, for a rule and for the defaults', () => {
    const none = { ...defaults.warranty, length: 0 }
    expect(warrantyFor(none, [], { productId: 'x', brand: null }).term).toBeNull()
    expect(
      warrantyFor(defaults.warranty, [rule({ kind: 'product', productId: 'x', length: 0 })], {
        productId: 'x',
        brand: null,
      }).term,
    ).toBeNull()
  })
})

describe('refundFeeFor', () => {
  const fee = { codPaise: 4900, prepaidPercent: 5 }

  it('COD keeps a flat amount, prepaid a percent of the refunded items', () => {
    expect(refundFeeFor(fee, { kind: 'return', cod: true, goodsPaise: 100000 })).toBe(4900)
    expect(refundFeeFor(fee, { kind: 'return', cod: false, goodsPaise: 99999 })).toBe(5000)
  })

  it('never more than the refund', () => {
    expect(refundFeeFor(fee, { kind: 'return', cod: true, goodsPaise: 3000 })).toBe(3000)
    expect(refundFeeFor(fee, { kind: 'return', cod: true, goodsPaise: 0 })).toBe(0)
  })

  it('exchanges, claims and RTOs pay none; nothing set is no fee', () => {
    for (const kind of ['exchange', 'warranty', 'rto']) {
      expect(refundFeeFor(fee, { kind, cod: true, goodsPaise: 100000 })).toBe(0)
    }
    const none = defaultReturnPolicy.refundFee
    expect(refundFeeFor(none, { kind: 'return', cod: true, goodsPaise: 100000 })).toBe(0)
  })
})

describe('request rules on the policy', () => {
  it('an old saved policy still parses, with the new rules off', () => {
    const p = parseReturnPolicy({ enabled: true, windowDays: 10 })
    expect(p.windowDays).toBe(10)
    expect(p).toMatchObject({
      reviewEvery: false,
      onePerOrder: false,
      unboxingVideo: false,
      showLink: true,
      refundFee: { codPaise: 0, prepaidPercent: 0 },
    })
  })

  it('"review every request" skips auto-approve', () => {
    const auto = { ...defaultReturnPolicy.autoApprove, enabled: true }
    const req = { reason: 'damaged', valuePaise: 100, requestedBy: 'customer' as const }
    expect(qualifiesForAutoApprove({ ...defaultReturnPolicy, autoApprove: auto }, req)).toBe(true)
    expect(
      qualifiesForAutoApprove(
        { ...defaultReturnPolicy, autoApprove: auto, reviewEvery: true },
        req,
      ),
    ).toBe(false)
  })

  it('the unboxing video is asked for damaged and wrong items only, when on', () => {
    const on = { unboxingVideo: true }
    expect(needsUnboxingVideo(on, 'damaged')).toBe(true)
    expect(needsUnboxingVideo(on, 'wrong_item')).toBe(true)
    expect(needsUnboxingVideo(on, 'quality')).toBe(false)
    expect(needsUnboxingVideo({ unboxingVideo: false }, 'damaged')).toBe(false)
  })
})
