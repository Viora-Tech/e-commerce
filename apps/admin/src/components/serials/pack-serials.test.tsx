// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { packSerialsContent } from '@/data/serials-flows'
import PackSerials from './pack-serials'
import { usePackScan } from './use-pack-scan'

const { api, role } = vi.hoisted(() => ({
  api: { serials: { getForOrder: vi.fn(), checkPackScan: vi.fn(), add: vi.fn() } },
  role: { write: true },
}))
vi.mock('@/lib/api-client', () => ({ api }))
vi.mock('@/hooks/use-permissions', () => ({
  usePermissions: () => ({ member: null, loading: false, hasPermission: () => role.write }),
}))

const MOUSE = {
  lineId: 'l1',
  variantId: 'v1',
  name: 'Hyperlight N / Black',
  partOf: null,
  sku: 'HL-N-BLK',
  imageUrl: null,
  toScan: 2,
  scanned: 0,
  packed: [],
  packedWithout: 0,
}
const ok = (serial: string) => ({
  result: 'ok',
  message: null,
  serial,
  lineId: 'l1',
  unit: { serial, product: { variantId: 'v1', title: 'Hyperlight N' } },
  needs: [],
})
const refuse = (result: string, message: string, serial = 'X') => ({
  result,
  message,
  serial,
  lineId: null,
  unit: null,
  needs: [],
})

const sent = vi.fn()
/** Packs with the hook the way both screens do; `share` is how much of the line goes now. */
function Pack({ share = 1 }: { share?: number }) {
  const scan = usePackScan({ orderId: 'o1', enabled: true, share: () => share })
  return (
    <>
      <PackSerials scan={scan} />
      <button type="button" onClick={() => sent(scan.problem, scan.payload())}>
        pack
      </button>
    </>
  )
}
const field = () => screen.findByLabelText<HTMLInputElement>(packSerialsContent.field)
const pack = () => fireEvent.click(screen.getByText('pack'))

describe('scanning while packing', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    role.write = true
    api.serials.getForOrder.mockResolvedValue({ order: {}, items: [MOUSE] })
    api.serials.checkPackScan.mockImplementation(({ serial }: { serial: string }) =>
      Promise.resolve(ok(serial)),
    )
  })

  it('draws nothing when no item tracks serials, and sends nothing', async () => {
    api.serials.getForOrder.mockResolvedValue({ order: {}, items: [] })
    render(<Pack />)
    await waitFor(() => expect(api.serials.getForOrder).toHaveBeenCalled())
    expect(screen.queryByLabelText(packSerialsContent.field)).toBeNull()
    pack()
    expect(sent).toHaveBeenCalledWith(null, undefined)
  })

  it('takes a scanner: code, Enter, code, Enter, and the cursor never leaves', async () => {
    const user = userEvent.setup()
    render(<Pack />)
    const input = await field()
    expect(document.activeElement).toBe(input)
    await user.keyboard('HL-1{Enter}HL-2{Enter}')
    expect(await screen.findByText('2 of 2 scanned')).toBeTruthy()
    expect(input.value).toBe('')
    expect(document.activeElement).toBe(input)
    // The second scan was checked with the first one already on the screen.
    expect(api.serials.checkPackScan.mock.calls[1]?.[0].scanned).toEqual([
      { lineId: 'l1', serials: ['HL-1'] },
    ])
    pack()
    expect(sent).toHaveBeenCalledWith(null, [{ lineId: 'l1', serials: ['HL-1', 'HL-2'] }])
  })

  it('says what was wrong with a scan, and missing serials only warn', async () => {
    api.serials.checkPackScan.mockResolvedValue(
      refuse('already_sold', 'HL-7 was sold with order #2402.'),
    )
    render(<Pack />)
    fireEvent.change(await field(), { target: { value: 'HL-7' } })
    fireEvent.click(screen.getByRole('button', { name: packSerialsContent.add }))
    expect((await screen.findByRole('alert')).textContent).toContain('sold with order #2402')
    expect(screen.getByText(packSerialsContent.missing(2))).toBeTruthy()
    pack()
    expect(sent).toHaveBeenCalledWith(null, undefined)
  })

  it('an unknown serial can be added and packed in one press', async () => {
    api.serials.checkPackScan.mockResolvedValueOnce(
      refuse('unknown', 'Serial NEW-1 is not in your serial numbers.', 'NEW-1'),
    )
    api.serials.add.mockResolvedValue({ added: [{ id: 's', serial: 'NEW-1' }], refused: [] })
    render(<Pack />)
    const input = await field()
    fireEvent.change(input, { target: { value: 'NEW-1' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    fireEvent.click(await screen.findByRole('button', { name: packSerialsContent.addAndPack }))
    expect(await screen.findByText('1 of 2 scanned')).toBeTruthy()
    expect(api.serials.add).toHaveBeenCalledWith({ variantId: 'v1', serials: ['NEW-1'] })
  })

  it('does not offer to add it to a member who may not change inventory', async () => {
    role.write = false
    api.serials.checkPackScan.mockResolvedValue(refuse('unknown', 'Not in your serial numbers.'))
    render(<Pack />)
    const input = await field()
    fireEvent.change(input, { target: { value: 'NEW-1' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(await screen.findByRole('alert')).toBeTruthy()
    expect(screen.queryByRole('button', { name: packSerialsContent.addAndPack })).toBeNull()
  })

  it('counts only the units going now, and says when fewer go than were scanned', async () => {
    const user = userEvent.setup()
    const { rerender } = render(<Pack />)
    await field()
    await user.keyboard('HL-1{Enter}HL-2{Enter}')
    await screen.findByText('2 of 2 scanned')
    rerender(<Pack share={0.5} />)
    expect(screen.getByText('2 of 1 scanned')).toBeTruthy()
    pack()
    expect(sent).toHaveBeenLastCalledWith(packSerialsContent.over(1), expect.anything())
    fireEvent.click(screen.getByRole('button', { name: packSerialsContent.remove('HL-2') }))
    pack()
    expect(sent).toHaveBeenLastCalledWith(null, [{ lineId: 'l1', serials: ['HL-1'] }])
  })
})
