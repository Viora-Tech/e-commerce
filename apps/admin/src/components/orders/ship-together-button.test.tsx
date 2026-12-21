// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { shipTogetherContent } from '@/data/order-cards'
import type { OrderDetail } from './order-detail-types'
import PartlyShippedCard from './partly-shipped-card'

const { api } = vi.hoisted(() => ({ api: { shipments: { joinParcels: vi.fn() } } }))
vi.mock('@/lib/api-client', () => ({ api }))

const line = (orderLineId: string, title: string, quantity: number) => ({
  orderLineId,
  title,
  variantTitle: 'Default',
  quantity,
  fulfilledQuantity: 0,
})
const parcel = (id: string, position: number, lines: ReturnType<typeof line>[]) => ({
  id,
  position,
  status: 'open',
  lines,
})
const order = (shipTogether: string[] | null) =>
  ({
    id: 'o1',
    number: 1,
    paymentStatus: 'paid',
    lines: [],
    parcels: [
      parcel('p1', 1, [line('l1', 'Mouse', 1)]),
      parcel('p2', 2, [line('l1', 'Mouse', 2), line('l2', 'Keyboard', 1)]),
    ],
    partShipping: { customerToldAt: null, shipTogether, parcels: [] },
  }) as unknown as OrderDetail
const onChanged = vi.fn()
const show = (shipTogether: string[] | null, canShip = true) =>
  render(<PartlyShippedCard order={order(shipTogether)} canShip={canShip} onChanged={onChanged} />)
const button = () => screen.queryByRole('button', { name: shipTogetherContent.button })

describe('Ship together', () => {
  beforeEach(() => {
    vi.resetAllMocks()
  })

  it('shows only when the server says the parcels can go as one, to staff who may ship', () => {
    const { unmount } = show(null)
    expect(button()).toBeNull()
    unmount()
    const second = show(['p1', 'p2'], false)
    expect(button()).toBeNull()
    second.unmount()
    show(['p1', 'p2'])
    expect(button()).not.toBeNull()
  })

  it('lists the items, joins the parcels once confirmed, and loads the order again', async () => {
    api.shipments.joinParcels.mockResolvedValue({ parcelId: 'p1' })
    show(['p1', 'p2'])
    fireEvent.click(button() as HTMLElement)
    const dialog = await screen.findByRole('alertdialog')
    expect(
      within(dialog)
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual(['Mouse× 3', 'Keyboard× 1'])
    expect(api.shipments.joinParcels).not.toHaveBeenCalled()
    fireEvent.click(within(dialog).getByRole('button', { name: shipTogetherContent.confirm }))
    await waitFor(() => expect(onChanged).toHaveBeenCalledOnce())
    expect(api.shipments.joinParcels).toHaveBeenCalledExactlyOnceWith({
      orderId: 'o1',
      fulfillmentOrderIds: ['p1', 'p2'],
    })
  })
})
