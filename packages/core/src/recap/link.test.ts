import { describe, expect, it } from 'vitest'
import { linkExpiry, recapUrl, signRecapToken, verifyRecapToken } from './link'

const SECRET = 'test-secret'
const STORE = '0190a000-0000-7000-8000-000000000001'
const CUSTOMER = '0190a000-0000-7000-8000-0000000000aa'
const now = new Date('2026-12-30T10:00:00Z')

const sign = (over: Partial<Parameters<typeof signRecapToken>[0]> = {}) =>
  signRecapToken(
    {
      purpose: 'recap',
      storeId: STORE,
      customerId: CUSTOMER,
      year: 2026,
      expiresAt: new Date('2027-02-01T00:00:00Z'),
      ...over,
    },
    SECRET,
  )

describe('recap links', () => {
  it('verifies its own token', () => {
    expect(verifyRecapToken(sign(), STORE, SECRET, now)).toMatchObject({
      ok: true,
      purpose: 'recap',
      customerId: CUSTOMER,
      year: 2026,
    })
  })

  it('refuses another store, another secret and a changed token', () => {
    const t = sign()
    expect(verifyRecapToken(t, '0190a000-0000-7000-8000-000000000002', SECRET, now)).toEqual({
      ok: false,
      reason: 'signature',
    })
    expect(verifyRecapToken(t, STORE, 'other', now)).toEqual({ ok: false, reason: 'signature' })
    expect(verifyRecapToken(t.replace('.2026.', '.2025.'), STORE, SECRET, now)).toEqual({
      ok: false,
      reason: 'signature',
    })
    expect(verifyRecapToken('nonsense', STORE, SECRET, now)).toEqual({
      ok: false,
      reason: 'malformed',
    })
  })

  it('stops after its end date', () => {
    expect(verifyRecapToken(sign(), STORE, SECRET, new Date('2027-02-02T00:00:00Z'))).toEqual({
      ok: false,
      reason: 'expired',
    })
  })

  it('ends at the midnight after the end day in store time', () => {
    expect(linkExpiry('2027-01-31', 'Asia/Kolkata').toISOString()).toBe('2027-01-31T18:30:00.000Z')
  })

  it('lets a sample customer open only as a preview', () => {
    expect(verifyRecapToken(sign({ customerId: 'sample-full' }), STORE, SECRET, now)).toEqual({
      ok: false,
      reason: 'signature',
    })
    expect(
      verifyRecapToken(
        sign({ customerId: 'sample-one', purpose: 'recap-preview' }),
        STORE,
        SECRET,
        now,
      ),
    ).toMatchObject({
      ok: true,
      purpose: 'recap-preview',
    })
  })

  it('builds the public address', () => {
    expect(recapUrl('https://shop.test/', 'abc')).toBe('https://shop.test/recap/abc')
  })
})
