import { describe, expect, it } from 'vitest'
import { CHARGE_OFF, chargeInput, previewChargePaise } from './cancellation-charge'

describe('cancellation charge preview', () => {
  it('keeps 5% of ₹57,397, rounded to whole paise like the server', () => {
    expect(previewChargePaise({ ...CHARGE_OFF, on: true }, 5739700)).toBe(286985)
    expect(previewChargePaise({ on: true, mode: 'percent', typed: '2.333' }, 200000)).toBe(4666)
  })

  it('takes typed rupees as paise', () => {
    expect(previewChargePaise({ on: true, mode: 'amount', typed: '250' }, 200000)).toBe(25000)
  })

  it('is null at zero, at or above the whole amount, or for text', () => {
    const at = (mode: 'percent' | 'amount', typed: string) =>
      previewChargePaise({ on: true, mode, typed }, 200000)
    expect(at('percent', '0')).toBeNull()
    expect(at('percent', '100')).toBeNull()
    expect(at('percent', '')).toBeNull()
    expect(at('amount', '2000')).toBeNull()
    expect(at('amount', '-1')).toBeNull()
    expect(at('amount', 'abc')).toBeNull()
  })

  it('sends the percent or the paise, nothing when off', () => {
    expect(chargeInput(CHARGE_OFF)).toBeUndefined()
    expect(chargeInput({ on: true, mode: 'percent', typed: '5' })).toEqual({ percent: 5 })
    expect(chargeInput({ on: true, mode: 'amount', typed: '99.5' })).toEqual({ amountPaise: 9950 })
  })
})
