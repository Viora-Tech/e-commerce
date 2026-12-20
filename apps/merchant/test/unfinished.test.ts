import { describe, expect, it } from 'vitest'
import { unfinishedCopy as copy } from '@/data/unfinished'
import {
  agoWords,
  basketChip,
  basketMessage,
  draftChip,
  firstName,
  phoneWords,
  sourceWord,
  unpaidMessage,
  worksFor,
} from '@/lib/unfinished'

const texts = copy.message.texts
const link = 'https://www.shop.in/checkout/recover/abc.1.sig_-'

describe('how long ago', () => {
  const now = new Date('2026-12-20T15:00:00Z') // 8:30 pm IST
  const ago = (at: string) => agoWords(at, copy.ago, now)
  it('counts minutes, then hours, then days', () => {
    expect(ago('2026-12-20T14:59:40Z')).toBe('just now')
    expect(ago('2026-12-20T14:35:00Z')).toBe('25 min ago')
    expect(ago('2026-12-20T09:00:00Z')).toBe('6 h ago')
    expect(ago('2026-12-19T09:00:00Z')).toBe('yesterday')
    expect(ago('2026-12-11T09:00:00Z')).toBe('11 Dec')
  })
  it('reads the server’s own time format, as the phone’s engine cannot', () => {
    expect(ago('2026-12-20 14:34:59.123456+00')).toBe('25 min ago')
  })
})

describe('where they came from', () => {
  it('names the app, else the kind of visit, else nothing', () => {
    expect(sourceWord({ channel: 'social', referrer: 'l.instagram.com' }, copy)).toBe('Instagram')
    expect(sourceWord({ channel: 'organic_search', source: 'google' }, copy)).toBe('Google')
    expect(sourceWord({ channel: 'affiliate' }, copy)).toBe('Affiliate')
    expect(sourceWord({ channel: 'something_new' }, copy)).toBeNull()
    expect(sourceWord(null, copy)).toBeNull()
  })
})

describe('chips', () => {
  it('says won back before reminded', () => {
    const at = new Date()
    expect(basketChip({ recovered: true, recoverySentAt: at }).key).toBe('wonBack')
    expect(basketChip({ recovered: false, recoverySentAt: at }).key).toBe('reminded')
    expect(basketChip({ recovered: false, recoverySentAt: null }).key).toBe('notReminded')
  })
  it('puts money that has to go back first', () => {
    const d = {
      source: 'checkout' as const,
      refundNeeded: false,
      shopperPaid: false,
      expiredAt: null,
      lastAttemptStatus: null,
      invoiceSentAt: null,
    }
    expect(draftChip(d).key).toBe('notTried')
    expect(draftChip({ ...d, lastAttemptStatus: 'failed' }).key).toBe('payFailed')
    expect(draftChip({ ...d, shopperPaid: true, lastAttemptStatus: 'failed' }).key).toBe('says')
    expect(draftChip({ ...d, refundNeeded: true, expiredAt: new Date() }).key).toBe('refundNeeded')
    expect(draftChip({ ...d, source: 'staff' }).key).toBe('draft')
    expect(draftChip({ ...d, source: 'staff', invoiceSentAt: new Date() }).key).toBe('invoiced')
  })
})

describe('the WhatsApp text', () => {
  const basket = { customerName: 'Dev Malhotra', lines: [{ productTitle: 'Cool 68 HE' }] }
  const words = { store: 'Waimers', link }

  it('always carries the shop’s own link, whole', () => {
    for (const kind of ['reminder', 'why', 'code'] as const) {
      const text = basketMessage(kind, basket, { ...words, code: 'SAVE5', offer: '5% off' }, texts)
      expect(text).toContain(link)
      expect(text).toMatch(/^Hi Dev, /)
      expect(text).not.toMatch(/[{}]/)
    }
  })
  it('names the code and what it gives', () => {
    const text = basketMessage('code', basket, { ...words, code: 'SAVE5', offer: '5% off' }, texts)
    expect(text).toContain('SAVE5 for 5% off')
  })
  it('counts the other items and greets nobody by an email', () => {
    const two = { customerName: 'dev@x.in', lines: [...basket.lines, { productTitle: 'Skates' }] }
    const text = basketMessage('reminder', two, words, texts)
    expect(text).toMatch(/^Hi, you still have Cool 68 HE and 1 more in/)
    expect(firstName('  ')).toBeNull()
  })
  it('keeps a product name with a dollar sign or braces as it is', () => {
    const odd = { customerName: null, lines: [{ productTitle: 'Pad $& {link} $1' }] }
    expect(basketMessage('reminder', odd, words, texts)).toContain('Pad $& {link} $1')
  })
  it('asks for an unpaid checkout with its pay link', () => {
    const text = unpaidMessage('Asha', { amount: '₹500', store: null, link }, texts)
    expect(text).toContain(link)
    expect(text).toContain('₹500 at our shop')
  })
})

describe('codes that work for a basket', () => {
  const code = {
    type: 'order',
    kind: 'code',
    code: 'SAVE5',
    lifecycle: 'active',
    managedBy: null,
    customerEligibility: 'all',
    usageLimit: null,
    usedCount: 0,
    minSubtotalPaise: null,
    minQuantity: null,
    appliesTo: 'all',
    shippingStateCount: 0,
  }
  const basket = { subtotalPaise: 100_000, itemCount: 1 }
  const works = (over: Partial<typeof code> | object) =>
    worksFor([{ ...code, ...over }], basket).length === 1

  it('offers a running code anyone can use', () => {
    expect(works({})).toBe(true)
    expect(works({ minSubtotalPaise: 100_000, minQuantity: 1, usageLimit: 2, usedCount: 1 })).toBe(
      true,
    )
    expect(works({ type: 'shipping' })).toBe(true)
  })
  it('leaves out one that might be refused at checkout', () => {
    for (const over of [
      { code: null },
      { kind: 'automatic' },
      { lifecycle: 'expired' },
      { managedBy: 'cart-upsell' },
      { customerEligibility: 'segments' },
      { usageLimit: 1, usedCount: 1 },
      { minSubtotalPaise: 100_001 },
      { minQuantity: 2 },
      { appliesTo: 'products' },
      { type: 'bxgy' },
      { type: 'shipping', shippingStateCount: 2 },
    ])
      expect(works(over)).toBe(false)
  })
})

describe('a phone number to read', () => {
  it('groups an Indian one and leaves others', () => {
    expect(phoneWords('9886021234')).toBe('+91 98860 21234')
    expect(phoneWords('+919886021234')).toBe('+91 98860 21234')
    expect(phoneWords('+1 415 555 0100')).toBe('+1 415 555 0100')
  })
})
