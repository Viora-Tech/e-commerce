/** SOURCE OF TRUTH: the order page's return notes — WHAT: the note under each claimed product, the old item's state and the result word / WHY: an open claim must not read as replaced, and only the claimed product carries a note */
import { describe, expect, it } from 'vitest'
import { orderRequestsContent as copy } from '@/data/order-requests'
import { formatters } from '@/lib/format'
import { oldItemText, requestNotes, resultLabel } from './order-requests'
import type { OrderReturn } from './use-order-returns'

const fmt = formatters('en')
const made = {
  id: 'new',
  number: 2624,
  createdAt: new Date('2026-12-21T08:00:00Z'),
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
  it('says replaced under the claimed product only, linked to the new order', () => {
    expect(requestNotes([request({})], copy, fmt)).toEqual({
      mouse: [{ text: 'Replaced on 21 Dec ·', link: '#2624', href: '/orders/new' }],
    })
  })

  it('says how many pieces when only some went back', () => {
    const one = request({ lines: [{ id: 'mouse', quantity: 2, returnQuantity: 1 }] })
    expect(requestNotes([one], copy, fmt).mouse?.[0]?.text).toBe('1 of 2: Replaced on 21 Dec ·')
  })

  it('says an open claim is open, and nothing for a declined one', () => {
    const open = request({ status: 'received', newOrder: null })
    expect(requestNotes([open], copy, fmt).mouse?.[0]).toMatchObject({
      text: 'Warranty claim open ·',
      link: 'R-2',
    })
    expect(requestNotes([request({ status: 'rejected', newOrder: null })], copy, fmt)).toEqual({})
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
