// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import TrackingFields, {
  EMPTY_TRACKING,
  type TrackingDraft,
  trackingPayload,
} from './tracking-fields'

const LINK = 'https://app.rapidshyp.com/t/90775825781'

/** The form as a page holds it; returns what would be saved right now. */
function setup(start: TrackingDraft = EMPTY_TRACKING) {
  let draft = start
  function Harness() {
    const [value, setValue] = useState(start)
    draft = value
    return <TrackingFields value={value} onChange={setValue} />
  }
  render(<Harness />)
  return () => trackingPayload(draft)
}

const field = (label: string) => screen.getByLabelText<HTMLInputElement>(label)
const NUMBER = 'Tracking number'
const URL_BOX = 'Tracking link (optional)'
const NAME = 'Courier name'
const paste = (label: string, value: string) =>
  fireEvent.change(field(label), { target: { value } })

describe('a courier link in the Tracking number box (order 2614)', () => {
  it('moves the link to its own box, shows the AWB and names RapidShyp', () => {
    const payload = setup()
    paste(NUMBER, LINK)
    expect(field(NUMBER).value).toBe('90775825781')
    expect(field(URL_BOX).value).toBe(LINK)
    expect(field(NAME).value).toBe('RapidShyp')
    expect(payload()).toEqual({
      courier: 'RapidShyp',
      trackingNumber: '90775825781',
      trackingUrl: LINK,
    })
  })

  it('waits for a link typed by hand to be finished', async () => {
    const payload = setup()
    await userEvent.type(field(NUMBER), LINK)
    expect(field(NUMBER).value).toBe(LINK)
    expect(payload()).toMatchObject({ trackingNumber: '90775825781', trackingUrl: LINK })
    await userEvent.tab()
    expect(field(NUMBER).value).toBe('90775825781')
    expect(field(URL_BOX).value).toBe(LINK)
  })

  it('asks for the number when the link has none, and never sends it as one to save', () => {
    const payload = setup()
    paste(NUMBER, 'https://app.rapidshyp.com/track')
    expect(screen.getByRole('alert').textContent).toContain('Enter the tracking number')
    // Sent as it is so the server refuses it, rather than packing without tracking.
    expect(payload().trackingNumber).toBe('https://app.rapidshyp.com/track')
  })

  it('keeps the courier the merchant picked or typed', () => {
    const payload = setup({ ...EMPTY_TRACKING, courierId: 'bluedart', picked: true })
    paste(NUMBER, LINK)
    expect(payload()).toEqual({
      courier: 'Blue Dart',
      trackingNumber: '90775825781',
      trackingUrl: LINK,
    })
    // A number typed over it is an ordinary Blue Dart number again.
    paste(NUMBER, '12345678901')
    expect(payload().trackingUrl).toContain('bluedart.com')
  })

  it('keeps a typed courier name and another link already given', () => {
    const payload = setup({
      ...EMPTY_TRACKING,
      otherName: 'Local courier',
      otherUrl: 'https://track.example.com/mine',
    })
    paste(NUMBER, LINK)
    expect(payload()).toEqual({
      courier: 'Local courier',
      trackingNumber: '90775825781',
      trackingUrl: 'https://track.example.com/mine',
    })
  })

  it('drops the RapidShyp name it filled when the link becomes another courier', () => {
    setup()
    paste(URL_BOX, LINK)
    expect(field(NAME).value).toBe('RapidShyp')
    paste(URL_BOX, 'https://track.example.com/90775825781')
    expect(field(NAME).value).toBe('')
  })

  it('still picks the courier of an ordinary number', () => {
    const payload = setup()
    paste(NUMBER, 'D57291883')
    expect(payload()).toMatchObject({ courier: 'DTDC', trackingNumber: 'D57291883' })
  })
})
