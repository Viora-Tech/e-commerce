// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import EditTrackingDialog from './edit-tracking-dialog'

const shipments = vi.hoisted(() => ({ updateTracking: vi.fn(async () => ({})) }))
vi.mock('@/lib/api-client', () => ({ api: { shipments } }))

const LINK = 'https://app.rapidshyp.com/t/90775825781'
const saved = { id: 's1', waybill: 'OLD-1', carrier: null, trackingUrl: 'https://old.example/1' }

const box = (label: string) => screen.getByLabelText<HTMLInputElement>(label)

describe('Edit tracking with a link pasted as the number (order 2614)', () => {
  beforeEach(() => {
    shipments.updateTracking.mockClear()
    render(<EditTrackingDialog shipment={saved} onClose={() => {}} onSaved={() => {}} />)
  })

  it('shows the AWB, the link and RapidShyp, and saves them', async () => {
    fireEvent.change(box('Tracking number'), { target: { value: LINK } })
    expect(box('Tracking number').value).toBe('90775825781')
    expect(box('Tracking link').value).toBe(LINK)
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(shipments.updateTracking).toHaveBeenCalledWith({
        shipmentId: 's1',
        waybill: '90775825781',
        courier: 'RapidShyp',
        trackingUrl: LINK,
      }),
    )
  })

  it('asks for the number when the link has none', () => {
    fireEvent.change(box('Tracking number'), { target: { value: 'https://rapidshyp.com/' } })
    expect(screen.getByRole('alert').textContent).toContain('Enter the tracking number')
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Save' }).disabled).toBe(true)
  })
})
