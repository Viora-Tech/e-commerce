/** SOURCE OF TRUTH: the order page's return notes — WHAT: the badge and note on each claimed product, the old item's state and the result word / WHY: an open claim must not read as replaced, and only the claimed product carries a badge */
import { describe, expect, it } from 'vitest'
import { orderRequestsContent as copy } from '@/data/order-requests'
import { formatters } from '@/lib/format'
import { oldItemText, requestMarks, resultLabel } from './order-requests'
import type { OrderReturn } from './use-order-returns'

const fmt = formatters('en')
const made = {
  id: 'new',
  number: 2624,
  createdAt: new Date('2026-12-21T08:00:00Z'),
  sentAt: null,
  parcel: null,
}
const request = (over: object): OrderReturn =>
  ({
    id: 'r2',
    label: 'R-2',
    kind: 'warranty',
    status: 'resolved',
    resolution: 'exchange',
    receivedAt: new Date('2026-12-21T08:00:00Z'),
    condition: 'damaged',
    newOrder: made,
    lines: [{ id: 'mouse', quantity: 1, returnQuantity: 1 }],
    ...over,
  }) as unknown as OrderReturn

describe('return notes on the order page', () => {
  const marks = (...returns: OrderReturn[]) => requestMarks(returns, copy, fmt)
  const badges = (...returns: OrderReturn[]) => marks(...returns).mouse?.badges
  const parcel = { courier: 'Delhivery', status: 'in_transit', expectedDate: null }
  const oneOfTwo = [{ id: 'mouse', quantity: 2, returnQuantity: 1 }]

  it('marks the claimed product only as replaced, linked to the new order', () => {
    expect(marks(request({}))).toEqual({
      mouse: {
        badges: [{ text: 'Replaced', tone: 'success' }],
        notes: [
          { text: 'New one in', link: '#2624', after: '· not sent yet', href: '/orders/new' },
        ],
      },
    })
  })

  it('says the new one is sent once a courier has its parcel', () => {
    expect(marks(request({ newOrder: { ...made, parcel } })).mouse?.notes[0]).toMatchObject({
      text: 'New one sent in',
      after: '',
    })
  })

  it('dates it once the new order is sent, also when marked fulfilled by hand', () => {
    const sentAt = new Date('2026-12-22T08:00:00Z')
    expect(marks(request({ newOrder: { ...made, sentAt } })).mouse?.notes[0]).toMatchObject({
      text: 'New one sent in',
      after: '· 22 Dec',
    })
  })

  it('counts the pieces when only some were replaced, and adds up one claim per piece', () => {
    const one = request({ lines: oneOfTwo })
    const other = request({ id: 'r3', label: 'R-3', lines: oneOfTwo })
    expect(badges(one)).toEqual([{ text: '1 of 2 replaced', tone: 'success' }])
    expect(badges(one, other)).toEqual([{ text: 'Replaced', tone: 'success' }])
    expect(marks(one, other).mouse?.notes).toHaveLength(2)
  })

  it('calls a size or colour swap exchanged', () => {
    expect(badges(request({ kind: 'exchange' }))?.[0]?.text).toBe('Exchanged')
    expect(badges(request({ kind: 'exchange', lines: oneOfTwo }))?.[0]?.text).toBe(
      '1 of 2 exchanged',
    )
  })

  it('names an open request in orange with its link, and nothing for a declined one', () => {
    const open = (kind: string) => request({ kind, status: 'received', newOrder: null })
    expect(marks(open('warranty')).mouse).toMatchObject({
      badges: [{ text: 'Warranty claim', tone: 'attention' }],
      notes: [{ text: 'Warranty claim open ·', link: 'R-2' }],
    })
    expect(badges(open('return'))?.[0]?.text).toBe('Return')
    expect(badges(open('exchange'))?.[0]?.text).toBe('Exchange')
    expect(marks(request({ status: 'rejected', newOrder: null }))).toEqual({})
  })

  it('keeps a parcel that came back without a badge', () => {
    const rto = request({ kind: 'rto', status: 'received', newOrder: null })
    expect(marks(rto).mouse).toMatchObject({ badges: [], notes: [{ text: 'Came back to you ·' }] })
  })

  it('tells where the old item is', () => {
    expect(oldItemText(request({}), copy, fmt)).toBe('back on 21 Dec, damaged')
    expect(oldItemText(request({ receivedAt: null }), copy, fmt)).toBe('not back yet')
  })

  it('finishes with what the customer got, and keeps the status while open', () => {
    expect(resultLabel(request({}), copy)).toBe('Replaced')
    expect(resultLabel(request({ kind: 'exchange' }), copy)).toBe('Exchanged')
    expect(resultLabel(request({ resolution: 'repair' }), copy)).toBe('Repaired')
    expect(resultLabel(request({ status: 'approved' }), copy)).toBeUndefined()
  })
})
