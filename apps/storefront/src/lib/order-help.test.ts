import { describe, expect, it } from 'vitest'
import { type OrderHelpInput, orderHelpBlocks } from './order-help'

const fmt = (d: Date) => d.toISOString().slice(0, 10)
const day = (s: string) => new Date(`${s}T12:00:00Z`)

const input = (over: Partial<OrderHelpInput> = {}): OrderHelpInput => ({
  orderNumber: 1042,
  ret: null,
  exchange: null,
  warranty: null,
  formatDate: fmt,
  ...over,
})

describe('order help blocks', () => {
  it('shows nothing when the shop has no returns, exchanges or warranty on', () => {
    expect(orderHelpBlocks(input())).toEqual([])
    expect(orderHelpBlocks(input({ ret: { why: 'disabled', closesAt: null } }))).toEqual([])
  })

  it('offers a return while the window is open, with the last day', () => {
    const [b] = orderHelpBlocks(input({ ret: { why: 'ok', closesAt: day('2027-01-03') } }))
    expect(b).toMatchObject({
      id: 'return',
      available: true,
      href: '/account/orders/1042/return',
      reason: 'Request a return until 2027-01-03.',
    })
  })

  it('says why a return or exchange is not possible', () => {
    const blocks = orderHelpBlocks(
      input({
        ret: { why: 'window_closed', closesAt: day('2027-01-03') },
        exchange: { why: 'not_delivered', closesAt: null },
      }),
    )
    expect(blocks.map((b) => [b.id, b.available, b.reason])).toEqual([
      ['return', false, 'Return window ended on 2027-01-03.'],
      ['exchange', false, 'Not delivered yet.'],
    ])
    const [swap] = orderHelpBlocks(input({ exchange: { why: 'nothing_to_swap', closesAt: null } }))
    expect(swap?.reason).toBe('No other size or colour to swap to right now.')
    const [imported] = orderHelpBlocks(input({ exchange: { why: 'disabled', closesAt: null } }))
    expect(imported?.reason).toBe('Exchanges are not available for this order.')
  })

  it('lists return, exchange and warranty in that order when all are on', () => {
    const blocks = orderHelpBlocks(
      input({
        ret: { why: 'ok', closesAt: day('2027-01-03') },
        exchange: { why: 'ok', closesAt: day('2027-01-03') },
        warranty: {
          open: true,
          cancelled: false,
          lines: [
            { endsAt: day('2027-06-01'), covered: true, claimable: 1 },
            { endsAt: day('2027-12-23'), covered: true, claimable: 1 },
            { endsAt: null, covered: false, claimable: 1 },
          ],
        },
      }),
    )
    expect(blocks.map((b) => b.id)).toEqual(['return', 'exchange', 'warranty'])
    expect(blocks[2]).toMatchObject({
      available: true,
      href: '/account/orders/1042/warranty',
      reason: 'Covered until 2027-12-23. Claim if it stops working.',
    })
  })

  it('explains a closed warranty claim', () => {
    const warranty = (
      lines: { endsAt: Date | null; covered: boolean; claimable: number }[],
      cancelled = false,
    ) => orderHelpBlocks(input({ warranty: { open: false, cancelled, lines } }))[0]?.reason
    expect(warranty([{ endsAt: null, covered: false, claimable: 1 }])).toBe(
      'These items have no warranty.',
    )
    expect(warranty([{ endsAt: day('2027-12-23'), covered: true, claimable: 1 }])).toBe(
      'Not delivered yet.',
    )
    expect(warranty([{ endsAt: day('2027-12-23'), covered: true, claimable: 0 }])).toBe(
      'Every item is already in a request.',
    )
    expect(warranty([{ endsAt: day('2026-01-02'), covered: false, claimable: 1 }])).toBe(
      'Warranty ended on 2026-01-02.',
    )
    expect(warranty([{ endsAt: day('2027-12-23'), covered: true, claimable: 1 }], true)).toBe(
      'This order was cancelled.',
    )
  })
})

describe('cancel and change address blocks', () => {
  const state = (
    cancel: 'ok' | 'off' | 'shipped' | 'requested',
    address: 'ok' | 'off' | 'shipped',
    mode: 'now' | 'request' = 'now',
  ) => ({ cancel: { why: cancel, mode }, address: { why: address } })

  it('shows both first while the order can still change, with the cancel mode', () => {
    const blocks = orderHelpBlocks(
      input({
        selfService: state('ok', 'ok', 'request'),
        ret: { why: 'not_delivered', closesAt: null },
      }),
    )
    expect(blocks.map((b) => b.id)).toEqual(['cancel', 'address', 'return'])
    expect(blocks[0]?.action).toEqual({ kind: 'cancel', mode: 'request' })
    expect(blocks[1]?.action?.kind).toBe('address')
  })

  it('hides them when off or shipped, and says a cancel was already asked for', () => {
    expect(orderHelpBlocks(input({ selfService: state('off', 'off') }))).toEqual([])
    expect(orderHelpBlocks(input({ selfService: state('shipped', 'shipped') }))).toEqual([])
    const [asked] = orderHelpBlocks(input({ selfService: state('requested', 'off') }))
    expect(asked?.available).toBe(false)
    expect(asked?.action).toBeUndefined()
  })
})
