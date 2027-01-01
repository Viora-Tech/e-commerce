// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import DraftAddressFields from './draft-address-fields'
import { type DraftAddressForm, EMPTY_ADDRESS } from './draft-address-state'

// The flag is decoration here: a plain element stands in for Next's image.
vi.mock('next/image', () => ({ default: () => <span data-flag="" /> }))

const indian: DraftAddressForm = {
  ...EMPTY_ADDRESS,
  name: 'Jordan Lee',
  line1: '500 Market St',
  city: 'Gurugram',
  stateCode: 'HR',
  pincode: '122001',
  phone: '9876543210',
}

/** The fields with their own state, as the draft form holds them; `seen` gets every change. */
function Harness({
  start,
  seen,
}: {
  start: DraftAddressForm
  seen: (a: DraftAddressForm) => void
}) {
  const [address, setAddress] = useState(start)
  return (
    <DraftAddressFields
      idPrefix="t"
      address={address}
      countries={['IN', 'US']}
      onChange={(next) => {
        seen(next)
        setAddress(next)
      }}
    />
  )
}

describe('DraftAddressFields country switch', () => {
  it("shows India's PIN code and state until another country is picked", async () => {
    const seen = vi.fn()
    render(<Harness start={indian} seen={seen} />)
    expect(screen.getByLabelText('Pincode')).toBeTruthy()
    expect(screen.queryByLabelText('Postal/ZIP code')).toBeNull()

    const country = screen.getByLabelText('Country/region') as HTMLInputElement
    expect(country.value).toBe('India')
    fireEvent.change(country, { target: { value: 'United States' } })
    fireEvent.keyDown(country, { key: 'ArrowDown' })
    fireEvent.click(await screen.findByRole('option', { name: /^United States$/ }))

    // The state and PIN code are India's: they start blank for the new country.
    expect(seen).toHaveBeenLastCalledWith(
      expect.objectContaining({ countryCode: 'US', stateCode: '', pincode: '', city: 'Gurugram' }),
    )
    expect(await screen.findByLabelText('Postal/ZIP code')).toBeTruthy()
    expect(screen.getByLabelText('State, province or region')).toBeTruthy()
    expect(screen.queryByLabelText('Pincode')).toBeNull()
  })

  it('takes free text for the region where the country has no list, and an optional postcode', () => {
    render(
      <Harness
        start={{ ...indian, countryCode: 'AE', stateCode: '', pincode: '' }}
        seen={vi.fn()}
      />,
    )
    const region = screen.getByLabelText('State or region (optional)') as HTMLInputElement
    expect(region.tagName).toBe('INPUT')
    expect(screen.getByLabelText('Postal code (optional)')).toBeTruthy()
  })
})
