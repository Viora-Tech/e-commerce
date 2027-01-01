import { describe, expect, it } from 'vitest'
import { dropOffRows } from './checkout-drop-off'

describe('checkout drop-off rows (owner, 12 Dec 2026)', () => {
  it('gives each step its count and the share of the step before that left', () => {
    const rows = dropOffRows({
      opened: 200,
      contact: 120,
      shipping: 90,
      paymentStarted: 45,
      paid: 40,
    })
    expect(rows.map((r) => [r.step, r.count, r.dropPct])).toEqual([
      ['opened', 200, null],
      ['contact', 120, 40],
      ['shipping', 90, 25],
      ['paymentStarted', 45, 50],
      ['paid', 40, 11],
    ])
  })

  it('shows no drop after a step with nobody in it', () => {
    const rows = dropOffRows({ opened: 0, contact: 0, shipping: 0, paymentStarted: 0, paid: 0 })
    expect(rows.every((r) => r.dropPct === null)).toBe(true)
  })
})
