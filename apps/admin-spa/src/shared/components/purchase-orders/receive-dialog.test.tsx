// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { toast } from 'sonner'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { purchaseOrderFormContent } from '@/data/inventory'
import { receiveSerialsContent } from '@/data/serials-flows'
import type { LoadedPurchaseOrder } from './form-state'
import ReceiveDialog from './receive-dialog'

const { receive, serials } = vi.hoisted(() => ({
  receive: vi.fn(),
  serials: {
    getReceivingNumbers: vi.fn(),
    getNumberPlan: vi.fn(),
    makeNumbers: vi.fn(),
    printStickers: vi.fn(),
  },
}))
vi.mock('@/lib/api-client', () => ({ api: { purchaseOrders: { receive }, serials } }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }))

const line = (id: string, title: string, quantity: number, trackSerials: boolean) => ({
  id,
  variantId: `v-${id}`,
  productTitle: title,
  variantTitle: 'Black',
  sku: id.toUpperCase(),
  imageUrl: null,
  quantity,
  received: 0,
  rejected: 0,
  trackSerials,
})
const po = (mouseTracks: boolean) =>
  ({
    id: 'po1',
    number: 33,
    supplierName: 'Hitscan',
    lines: [line('mouse', 'Hyperlight N', 20, mouseTracks), line('pad', 'Glide XL', 30, false)],
  }) as unknown as LoadedPurchaseOrder

const onReceived = vi.fn()
const open = (tracks = true) =>
  render(
    <ReceiveDialog
      po={po(tracks)}
      costs={null}
      open
      onOpenChange={vi.fn()}
      onReceived={onReceived}
    />,
  )
const { receiving } = purchaseOrderFormContent
const button = (name: string | RegExp) => screen.getByRole('button', { name })
const accept = (value: string) =>
  fireEvent.change(screen.getByLabelText(/Accept: Hyperlight N/), { target: { value } })

/** Types serials in the mouse line's box and saves it. */
async function scan(text: string) {
  fireEvent.click(button(/(Add|Edit) serials: Hyperlight N/))
  const box = await screen.findByPlaceholderText(/Scan or paste/)
  fireEvent.change(box, { target: { value: text } })
  const save = within(box.closest('form') as HTMLElement).getByRole('button', { name: 'Save' })
  return { box, save: save as HTMLButtonElement }
}

/** The numbers made before are known: Receive can be pressed. */
const loaded = () =>
  waitFor(() => expect((button(receiving.confirm) as HTMLButtonElement).disabled).toBe(false))

describe('ReceiveDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    serials.getReceivingNumbers.mockResolvedValue([])
    serials.getNumberPlan.mockResolvedValue({
      prefix: 'HL-',
      first: 'HL-00001',
      last: 'HL-00003',
      lastPrint: null,
    })
    serials.printStickers.mockResolvedValue({ file: new File(['%PDF'], 's.pdf') })
    vi.spyOn(window, 'open').mockReturnValue(null)
    URL.createObjectURL = vi.fn(() => 'blob:x')
    URL.revokeObjectURL = vi.fn()
    receive.mockResolvedValue({ units: 3, rejected: 0, serials: { added: [], refused: [] } })
  })

  it('an order where nothing tracks serials keeps the plain table', () => {
    open(false)
    expect(screen.getByText(receiving.body)).toBeTruthy()
    expect(screen.queryByText(receiveSerialsContent.notNeeded)).toBeNull()
    expect(screen.queryByRole('button', { name: /serials/ })).toBeNull()
  })

  it('counts the serials against the accepted units and receives with some missing', async () => {
    open()
    expect(screen.getByText(receiveSerialsContent.notNeeded)).toBeTruthy()
    accept('3')
    const { save } = await scan('A1\nA2\n')
    fireEvent.click(save)
    expect(await screen.findByText('2 of 3 serials added')).toBeTruthy()
    expect(screen.getByText('1 still missing')).toBeTruthy()
    await loaded()
    fireEvent.click(button(receiving.confirm))
    await waitFor(() => expect(onReceived).toHaveBeenCalled())
    expect(receive).toHaveBeenCalledWith({
      id: 'po1',
      receipts: [{ lineId: 'mouse', accepted: 3, rejected: 0, serials: ['A1', 'A2'] }],
    })
  })

  it('more serials than accepted units is blocked, in the box and on Receive', async () => {
    open()
    await loaded()
    accept('2')
    const { box, save } = await scan('A1\nA2\nA3')
    expect(screen.getByText(/3 serials for 2 accepted units/)).toBeTruthy()
    expect(save.disabled).toBe(true)
    fireEvent.change(box, { target: { value: 'A1\nA2' } })
    fireEvent.click(save)
    await waitFor(() => expect(screen.queryByPlaceholderText(/Scan or paste/)).toBeNull())
    accept('1')
    fireEvent.click(button(receiving.confirm))
    expect(receive).not.toHaveBeenCalled()
    expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('more serials'))
  })

  it('serials the server refused stay on screen with the reason until closed', async () => {
    receive.mockResolvedValue({
      units: 2,
      rejected: 0,
      serials: {
        added: [],
        refused: [
          { serial: 'A2', reason: 'exists', message: 'A2 is already in use.', lineId: 'm' },
        ],
      },
    })
    open()
    await loaded()
    accept('2')
    const { save } = await scan('A1\nA2')
    fireEvent.click(save)
    await waitFor(() => expect(screen.queryByPlaceholderText(/Scan or paste/)).toBeNull())
    fireEvent.click(button(receiving.confirm))
    expect(await screen.findByText('A2 is already in use.')).toBeTruthy()
    expect(onReceived).not.toHaveBeenCalled()
    fireEvent.click(button(receiveSerialsContent.after.close))
    expect(onReceived).toHaveBeenCalled()
  })

  it('makes numbers for a line, and Receive sends them with the scanned serials', async () => {
    serials.getReceivingNumbers.mockResolvedValue([
      { lineId: 'mouse', made: [], numbering: 'made' },
    ])
    serials.makeNumbers.mockResolvedValue({ serials: ['HL-00001', 'HL-00002', 'HL-00003'] })
    open()
    await loaded()
    accept('3')
    expect(screen.getByText('Same barcode on every box')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Add serials: Hyperlight N/ })).toBeNull()
    fireEvent.click(button(/Make numbers and print stickers: Hyperlight N/))
    fireEvent.click(await screen.findByRole('button', { name: 'Make and print 3' }))
    await waitFor(() => expect(serials.printStickers).toHaveBeenCalledTimes(1))
    expect(serials.makeNumbers).toHaveBeenCalledWith(
      expect.objectContaining({
        variantId: 'v-mouse',
        purchaseOrderLineId: 'mouse',
        prefix: 'HL-',
        count: 3,
        size: '50x25',
        paper: 'label',
      }),
    )
    fireEvent.click(await screen.findByRole('button', { name: 'Done' }))
    expect(await screen.findByText('3 of 3 numbers made')).toBeTruthy()
    expect(screen.getByText('HL-00001 to HL-00003')).toBeTruthy()
    fireEvent.click(button(receiving.confirm))
    await waitFor(() => expect(receive).toHaveBeenCalled())
    expect(receive.mock.calls[0]?.[0].receipts).toEqual([
      { lineId: 'mouse', accepted: 3, rejected: 0, serials: ['HL-00001', 'HL-00002', 'HL-00003'] },
    ])
  })

  it('numbers made earlier are still there; a short delivery leaves the rest waiting', async () => {
    serials.getReceivingNumbers.mockResolvedValue([
      { lineId: 'mouse', made: ['HL-00001', 'HL-00002', 'HL-00003'], numbering: 'made' },
    ])
    open()
    expect(await screen.findByText('3 numbers made')).toBeTruthy()
    accept('2')
    fireEvent.click(button(/Print again: Hyperlight N/))
    fireEvent.click(await screen.findByRole('button', { name: 'Print again' }))
    await waitFor(() =>
      expect(serials.printStickers).toHaveBeenCalledWith(
        expect.objectContaining({ serials: ['HL-00001', 'HL-00002', 'HL-00003'] }),
      ),
    )
    expect(serials.makeNumbers).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    fireEvent.click(await screen.findByRole('button', { name: receiving.confirm }))
    await waitFor(() => expect(receive).toHaveBeenCalled())
    expect(receive.mock.calls[0]?.[0].receipts[0].serials).toEqual(['HL-00001', 'HL-00002'])
  })
})
