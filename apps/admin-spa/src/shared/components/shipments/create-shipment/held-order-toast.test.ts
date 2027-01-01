import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createShipmentContent } from '@/data/create-shipment'

const toast = vi.hoisted(() => ({ error: vi.fn() }))
vi.mock('sonner', () => ({ toast }))

const { heldOrderPanel, toastHeldOrder } = await import('./held-order-toast')
const copy = createShipmentContent.heldOrder

const held = { data: { provider: 'shipway', heldOrderRef: '2668' } }

describe('held order toast', () => {
  beforeEach(() => toast.error.mockClear())

  it('knows the panel of a courier that kept the order', () => {
    expect(heldOrderPanel(held)).toEqual({ label: 'Shipway', url: 'https://app.shipway.com/' })
    expect(heldOrderPanel({ data: { provider: 'delhivery', heldOrderRef: '1' } })).toBeNull()
    expect(heldOrderPanel({ data: { provider: 'shipway' } })).toBeNull()
    expect(heldOrderPanel(new Error('nope'))).toBeNull()
  })

  it('says the order was sent there, with the reason under it and a button', () => {
    expect(toastHeldOrder(held, 'Shipway did not book the parcel: no carrier.', copy)).toBe(true)
    const [title, data] = toast.error.mock.calls[0] ?? []
    expect(title).toBe('Order sent to Shipway, book it there')
    expect(data.description).toBe('Shipway did not book the parcel: no carrier.')
    expect(data.action.label).toBe('Open Shipway')
  })

  it('leaves any other error to the caller', () => {
    expect(toastHeldOrder(new Error('x'), 'x', copy)).toBe(false)
    expect(toast.error).not.toHaveBeenCalled()
  })
})
