/** SOURCE OF TRUTH: manual payment row tests — WHAT: when a UPI / bank transfer row is ready and live at checkout / WHY: guard Settings › Payments manual methods */
import { describe, expect, it } from 'vitest'
import {
  anyManualRowLive,
  INTL_ACCOUNTS_KEY,
  IntlBankSchema,
  intlBankAccountFor,
  manualConfigForCheckout,
  manualRowReady,
} from './manual-rows'

const both = {
  upiId: 'shop@hdfcbank',
  payeeName: 'Shop',
  bankName: 'HDFC',
  accountName: 'Shop Pvt Ltd',
  accountNumber: '1234567890',
  ifsc: 'HDFC0001234',
  note: 'Quote your order number.',
}

describe('manual payment rows', () => {
  it('a store saved before the rows existed keeps both details and its note', () => {
    expect(manualConfigForCheckout(both, undefined)).toEqual(both)
  })

  it('a row that is off hides its details from the shopper', () => {
    const cfg = manualConfigForCheckout(both, { upi: { on: false }, bank: { on: true } })
    expect(cfg.upiId).toBeUndefined()
    expect(cfg.payeeName).toBeUndefined()
    expect(cfg.accountNumber).toBe('1234567890')
  })

  it("adds each live row's own instructions under the shared note", () => {
    const cfg = manualConfigForCheckout(both, {
      upi: { on: true, note: 'Pay within 24 hours.' },
      bank: { on: false, note: 'Never shown.' },
    })
    expect(cfg.note).toBe('Quote your order number.\nPay within 24 hours.')
  })

  it('is ready only with every detail the row needs', () => {
    expect(manualRowReady('upi', { upiId: 'a@b' })).toBe(false)
    expect(manualRowReady('upi', { upiId: 'a@b', payeeName: 'A' })).toBe(true)
    expect(manualRowReady('bank', { bankName: 'HDFC', accountNumber: '1', ifsc: 'X' })).toBe(false)
  })

  it('is live when one row is on with its details', () => {
    expect(anyManualRowLive(both, { upi: { on: false }, bank: { on: false } })).toBe(false)
    expect(anyManualRowLive({ upiId: 'a@b', payeeName: 'A' }, { bank: { on: true } })).toBe(true)
    expect(anyManualRowLive({ upiId: 'a@b', payeeName: 'A' }, { upi: { on: false } })).toBe(false)
  })
})

describe('bank transfer abroad', () => {
  const usd = {
    currency: 'USD',
    bankName: 'Example Bank NA',
    accountHolder: 'Example Store',
    accountNumber: '000123456789',
  }

  it('finds the account for a currency only while it is on', () => {
    expect(intlBankAccountFor({ on: true, accounts: [usd] }, 'usd')).toEqual(usd)
    expect(intlBankAccountFor({ on: false, accounts: [usd] }, 'USD')).toBeNull()
    expect(intlBankAccountFor({ on: true, accounts: [usd] }, 'GBP')).toBeNull()
    expect(intlBankAccountFor({ on: true, accounts: [usd] }, 'INR')).toBeNull()
  })

  it('keeps the manual provider at checkout with only accounts abroad', () => {
    expect(anyManualRowLive({}, { upi: { on: false }, bank: { on: false } })).toBe(false)
    expect(
      anyManualRowLive(
        {},
        { upi: { on: false }, bank: { on: false } },
        { on: true, accounts: [usd] },
      ),
    ).toBe(true)
  })

  it('carries the accounts to checkout as JSON, and drops them when off', () => {
    const on = manualConfigForCheckout({}, undefined, { on: true, accounts: [usd] })
    expect(JSON.parse(on[INTL_ACCOUNTS_KEY] ?? '[]')).toEqual([usd])
    const off = manualConfigForCheckout({ [INTL_ACCOUNTS_KEY]: '[]' }, undefined, {
      on: false,
      accounts: [usd],
    })
    expect(off[INTL_ACCOUNTS_KEY]).toBeUndefined()
  })

  it('allows one account per currency', () => {
    expect(IntlBankSchema.safeParse({ on: true, accounts: [usd, usd] }).success).toBe(false)
    expect(IntlBankSchema.safeParse({ on: true, accounts: [usd] }).success).toBe(true)
  })
})
