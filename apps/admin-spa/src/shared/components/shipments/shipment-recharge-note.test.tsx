// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import ShipmentRechargeNote from './shipment-recharge-note'

const base = {
  weightGrams: 1470,
  chargedWeightGrams: 4062,
  bookedChargePaise: 26_288,
  billedChargePaise: 76_939,
  billedAt: '2026-12-02T08:55:11.000Z',
  billedZone: 'D',
  billedMode: 'E',
  billedSource: 'import',
}

describe('ShipmentRechargeNote', () => {
  it('says what the courier charged against what was sent, and the extra', () => {
    render(
      <ShipmentRechargeNote
        shipment={{
          ...base,
          recharge: { extraPaise: 50_651, weightUpGrams: 2592, recharged: true },
        }}
      />,
    )
    expect(
      screen.getByText(/Courier charged 4\.06 kg, you sent 1\.47 kg · \+₹506\.51/),
    ).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Weight disputes' })).toBeTruthy()
  })

  it('shows nothing when the bill matches the booking', () => {
    const { container } = render(
      <ShipmentRechargeNote
        shipment={{ ...base, recharge: { extraPaise: 0, weightUpGrams: 0, recharged: false } }}
      />,
    )
    expect(container.textContent).toBe('')
  })
})
