// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { NuqsTestingAdapter } from 'nuqs/adapters/testing'
import type { ComponentProps } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import SerialsPage from '@/app/(admin)/stock/serial-numbers/serials-page'
import { serialAddContent, serialsContent } from '@/data/serials'
import { parseSerialListQuery, serialListInput } from '@/lib/serial-list'

type Initial = ComponentProps<typeof SerialsPage>['initial']

const { api, role } = vi.hoisted(() => ({
  api: {
    serials: {
      list: vi.fn(),
      listProducts: vi.fn(),
      add: vi.fn(),
      writeOff: vi.fn(),
      exportRows: vi.fn(),
      getNumberPlan: vi.fn(),
    },
  },
  role: { write: true },
}))
vi.mock('@/lib/api-client', () => ({ api }))
vi.mock('@/hooks/use-permissions', () => ({
  usePermissions: () => ({ member: null, loading: false, hasPermission: () => role.write }),
}))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/stock/serial-numbers',
}))

const MOUSE = {
  variantId: 'v1',
  productId: 'p1',
  title: 'Hyperlight N',
  variantTitle: 'Black',
  sku: 'HL-N-BLK',
  imageUrl: null,
  onHand: 10,
  inStock: 1,
  missing: 9,
  numbering: null,
}
const ROW = {
  id: 's1',
  serial: 'HL24K-00871',
  status: 'sold',
  product: {
    id: 'p1',
    title: 'Hyperlight N',
    variantId: 'v1',
    variantTitle: 'Black',
    sku: 'HL-N-BLK',
    imageUrl: null,
  },
  location: null,
  cameInWith: { purchaseOrderId: 'po', number: 33, receivedAt: new Date('2026-12-02') },
  addedAt: new Date('2026-12-02'),
  order: {
    id: 'o1',
    number: 2481,
    placedAt: new Date('2026-12-14'),
    soldAt: new Date('2026-12-14'),
    customerName: 'Asha Verma',
  },
  replaces: null,
  replacedBy: null,
  warranty: {
    state: 'covered',
    endsAt: new Date('2027-12-14'),
    daysLeft: 360,
    startsAt: new Date('2026-12-14'),
    startFrom: 'delivered',
  },
}
const initial = (patch: Partial<Record<keyof Initial, unknown>> = {}) =>
  ({
    input: serialListInput(parseSerialListQuery({})),
    result: {
      rows: [ROW],
      total: 1,
      counts: { all: 464, in_stock: 148, sold: 312, replaced: 4, returned: 0 },
    },
    totals: {
      inStock: 148,
      withCustomers: 312,
      soldSince: new Date('2026-12-02'),
      replaced: 4,
      waitingForBrand: 2,
      returned: 0,
      writtenOff: 0,
      missing: 9,
      trackedProducts: 6,
    },
    products: [MOUSE],
    locations: [{ id: 'l1', name: 'Delhi', fulfilsOnlineOrders: true }],
    ...patch,
  }) as unknown as Initial

const open = (props = initial(), search = '') =>
  render(
    <NuqsTestingAdapter searchParams={search} hasMemory>
      <SerialsPage initial={props} />
    </NuqsTestingAdapter>,
  )

describe('Stock › Serial numbers', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    role.write = true
    api.serials.list.mockResolvedValue(initial().result)
    api.serials.listProducts.mockResolvedValue([MOUSE])
  })

  it('shows the cards, the tab counts and a unit without asking the server again', () => {
    open()
    expect(screen.getByText('148 units')).toBeTruthy()
    expect(screen.getByText('2 waiting for the brand')).toBeTruthy()
    expect(screen.getByRole('tab', { name: /With customers\s*312/ })).toBeTruthy()
    const row = screen.getByText('HL24K-00871').closest('tr') as HTMLElement
    for (const text of ['#PO33', '#2481', 'Asha Verma', '360 days left', 'With customer']) {
      expect(within(row).getByText(text)).toBeTruthy()
    }
    expect(api.serials.list).not.toHaveBeenCalled()
  })

  it('a tab asks the server for that tab', async () => {
    open()
    fireEvent.click(screen.getByRole('tab', { name: /Replaced/ }))
    await waitFor(() =>
      expect(api.serials.list).toHaveBeenCalledWith(
        expect.objectContaining({ tab: 'replaced', page: 1 }),
      ),
    )
  })

  it('the Missing serials card lists the products, and Add opens their box', async () => {
    api.serials.add.mockResolvedValue({
      added: [{ id: 's2', serial: 'A1' }],
      refused: [{ serial: 'A2', reason: 'exists', message: 'A2 is already in your serials.' }],
    })
    open()
    fireEvent.click(screen.getByRole('button', { name: /Missing serials/ }))
    fireEvent.click(await screen.findByRole('button', { name: 'Add serials: Hyperlight N' }))
    const box = await screen.findByPlaceholderText(serialAddContent.listPlaceholder)
    // A scanner types where the cursor is: the closing list must not take it back to its card.
    await new Promise((done) => setTimeout(done, 50))
    expect(document.activeElement).toBe(box)
    fireEvent.change(box, { target: { value: 'A1\nA2\na2\n' } })
    expect(screen.getByText(/2 serials · 1 is in the list twice/)).toBeTruthy()
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: serialAddContent.submit }),
    )
    // The refused one stays in the box with its reason.
    expect(await screen.findByText('A2 is already in your serials.')).toBeTruthy()
    expect((box as HTMLTextAreaElement).value).toBe('A2')
    expect(api.serials.add).toHaveBeenCalledWith({
      variantId: 'v1',
      serials: ['A1', 'A2'],
      locationId: 'l1',
    })
  })

  it('a product with made numbers goes from Missing serials to the stickers dialog', async () => {
    api.serials.listProducts.mockResolvedValue([{ ...MOUSE, numbering: 'made' }])
    api.serials.getNumberPlan.mockResolvedValue({
      prefix: 'HL-',
      first: 'HL-00002',
      last: 'HL-00010',
      lastPrint: null,
    })
    open()
    fireEvent.click(screen.getByRole('button', { name: /Missing serials/ }))
    expect(
      await screen.findByText('1 of 10 have a number · same barcode on every box'),
    ).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^Add serials: / })).toBeNull()
    fireEvent.click(
      screen.getByRole('button', { name: 'Make numbers and print stickers: Hyperlight N' }),
    )
    expect(await screen.findByRole('button', { name: 'Make and print 9' })).toBeTruthy()
    expect(await screen.findByText('HL-00002 to HL-00010')).toBeTruthy()
  })

  it('a member who may not change inventory sees no add, import or ticks', () => {
    role.write = false
    open()
    expect(screen.queryByRole('button', { name: serialsContent.add })).toBeNull()
    expect(screen.queryByRole('button', { name: serialsContent.import })).toBeNull()
    expect(screen.queryByRole('checkbox')).toBeNull()
  })

  it('with no product tracking serials it explains the switch instead', () => {
    const { totals, result } = initial()
    open(
      initial({
        totals: { ...totals, trackedProducts: 0, missing: 0 },
        products: [],
        result: {
          ...result,
          rows: [],
          total: 0,
          counts: { all: 0, in_stock: 0, sold: 0, replaced: 0, returned: 0 },
        },
      }),
    )
    expect(screen.getByText(serialsContent.off.heading)).toBeTruthy()
    expect(screen.queryByRole('button', { name: serialsContent.add })).toBeNull()
    expect(screen.queryByRole('button', { name: serialsContent.export })).toBeNull()
  })
})
