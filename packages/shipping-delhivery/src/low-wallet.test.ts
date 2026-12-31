import { describe, expect, it } from 'bun:test'
import { lowWallet, walletRefusal } from './label-pickup'

describe('Delhivery low-wallet pickup refusal', () => {
  it('words the refusal with both ways out', () => {
    const w = lowWallet('prepaid: Client wallet balance is 81.32 which is less than 500.0')
    expect(w).toEqual({ balance: '81.32', minimum: '500.0' })
    const text = walletRefusal(w!)
    expect(
      text.startsWith('Pickup not booked: Delhivery wallet is low. The wallet has ₹81.32.'),
    ).toBe(true)
    expect(text).toContain('Delhivery needs ₹500 before it takes a pickup from Koomerce.')
    expect(text).toContain("Delhivery One doesn't check the wallet.")
  })
  it('ignores other refusals', () => {
    expect(lowWallet('Invalid pickup location')).toBeNull()
  })
})
