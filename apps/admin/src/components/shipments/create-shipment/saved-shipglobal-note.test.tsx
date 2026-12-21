// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import shipglobalHindi from '@/data/hi/shipglobal'
import { shipglobalBookingContent } from '@/data/shipglobal'
import { LocaleContext } from '@/hooks/use-copy'
import { addTranslations, localize } from '@/lib/copy'
import type { ShipmentDraft } from './flow-state'
import SavedShipglobalNote, { shipglobalRefusal } from './saved-shipglobal-note'

afterEach(cleanup)
addTranslations(shipglobalHindi)

const refused = (data: object) => Object.assign(new Error('from the API'), { data })
const draftWith = (saved: object) =>
  ({
    savedOrders: [
      { orderId: 'o', fulfillmentOrderId: 'p1', provider: 'shipglobal', number: 'SG1', ...saved },
    ],
  }) as unknown as ShipmentDraft

describe('ShipGlobal bookings that stopped halfway', () => {
  it('says the empty wallet case in English and in Hindi', () => {
    const err = refused({ code: 'saved_order', step: 'add_money', number: 'SG1', said: 'No money' })
    const en = shipglobalRefusal(err, shipglobalBookingContent)
    expect(en).toContain('saved at ShipGlobal as SG1')
    expect(en).toContain('pays for this same order')
    expect(en).toContain('ShipGlobal said: "No money"')
    // The panel is where they must NOT pay in this case.
    expect(en).not.toContain('panel')
    const hi = shipglobalRefusal(err, localize(shipglobalBookingContent, 'hi'))
    expect(hi).toContain('SG1')
    expect(hi).toContain('वॉलेट')
  })

  it('leaves every other refusal to its own message', () => {
    expect(shipglobalRefusal(new Error('No HS code'), shipglobalBookingContent)).toBeNull()
    expect(
      shipglobalRefusal(refused({ code: 'no_pickup_location' }), shipglobalBookingContent),
    ).toBeNull()
  })

  it('shows the saved order of the parcel on screen only', () => {
    const draft = draftWith({ payment: 'unpaid' })
    const { rerender } = render(<SavedShipglobalNote draft={draft} parcelId="p1" />)
    expect(screen.getByText('Already saved at ShipGlobal as SG1')).toBeTruthy()
    rerender(<SavedShipglobalNote draft={draft} parcelId="p2" />)
    expect(screen.queryByText('Already saved at ShipGlobal as SG1')).toBeNull()
  })

  it('speaks Hindi to a Hindi member', () => {
    render(
      <LocaleContext value="hi">
        <SavedShipglobalNote draft={draftWith({ payment: 'unpaid' })} parcelId="p1" />
      </LocaleContext>,
    )
    expect(screen.getByText(/पहले से सेव है/)).toBeTruthy()
  })
})
