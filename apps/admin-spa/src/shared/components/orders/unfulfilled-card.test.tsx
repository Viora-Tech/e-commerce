// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { orderDetailContent } from '@/data/order-detail'
import { packSerialsContent } from '@/data/serials-flows'
import type { OrderDetail } from './order-detail-types'
import UnfulfilledCard from './unfulfilled-card'

const { api } = vi.hoisted(() => ({
  api: { orders: { fulfil: vi.fn() }, serials: { getForOrder: vi.fn(), checkPackScan: vi.fn() } },
}))
vi.mock('@/lib/api-client', () => ({ api }))
vi.mock('./same-box-field', () => ({ default: () => null }))
vi.mock('@/hooks/use-permissions', () => ({
  usePermissions: () => ({ member: null, loading: false, hasPermission: () => true }),
}))

const order = {
  id: 'o1',
  status: 'confirmed',
  shippingRateName: null,
  parcels: [],
  lines: [
    {
      id: 'l1',
      title: 'Hyperlight N',
      variantTitle: 'Black',
      imageUrl: null,
      quantity: 2,
      fulfilledQuantity: 0,
    },
  ],
} as unknown as OrderDetail
const ITEM = {
  lineId: 'l1',
  variantId: 'v1',
  name: 'Hyperlight N / Black',
  partOf: null,
  toScan: 2,
}
const card = (fulfilling: boolean) => (
  <UnfulfilledCard order={order} fulfilling={fulfilling} onCancel={vi.fn()} onDone={vi.fn()} />
)
const confirm = () =>
  fireEvent.click(
    screen.getByRole('button', { name: orderDetailContent.fulfilDialog.confirmShort }),
  )

describe('Fulfil items', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    api.orders.fulfil.mockResolvedValue({})
    api.serials.getForOrder.mockResolvedValue({ order: {}, items: [ITEM] })
    api.serials.checkPackScan.mockResolvedValue({
      result: 'ok',
      message: null,
      serial: 'HL-1',
      lineId: 'l1',
      unit: { serial: 'HL-1', product: { variantId: 'v1', title: 'Hyperlight N' } },
    })
  })

  it('asks about serials only once it is open, and packs with the ones scanned', async () => {
    const { rerender } = render(card(false))
    expect(api.serials.getForOrder).not.toHaveBeenCalled()
    rerender(card(true))
    const input = await screen.findByLabelText(packSerialsContent.field)
    fireEvent.change(input, { target: { value: 'HL-1' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    await screen.findByText('1 of 2 scanned')
    // One serial is still missing: it packs all the same.
    confirm()
    await waitFor(() =>
      expect(api.orders.fulfil).toHaveBeenCalledWith(
        expect.objectContaining({
          lines: [{ lineId: 'l1', quantity: 2 }],
          serials: [{ lineId: 'l1', serials: ['HL-1'] }],
        }),
      ),
    )
  })

  it('an order with nothing that tracks serials looks and packs as before', async () => {
    api.serials.getForOrder.mockResolvedValue({ order: {}, items: [] })
    render(card(true))
    await waitFor(() => expect(api.serials.getForOrder).toHaveBeenCalled())
    expect(screen.queryByLabelText(packSerialsContent.field)).toBeNull()
    confirm()
    await waitFor(() => expect(api.orders.fulfil).toHaveBeenCalled())
    expect(api.orders.fulfil.mock.calls[0]?.[0].serials).toBeUndefined()
  })
})
