import { describe, expect, it } from 'vitest'
import { type AdOrderRow, classifyAdOrder, matchCampaign } from './attribution'

const HOUR = 3_600_000
const placed = new Date('2026-12-20T10:00:00.000Z')

/** A paid prepaid order placed two hours after its ad click. */
const row = (over: Partial<AdOrderRow> = {}): AdOrderRow => ({
  id: 'o1',
  number: 2641,
  placedAt: placed,
  totalPaise: 8_999_00,
  carriedOverPaise: null,
  refundedPaise: 0,
  paymentMethod: 'razorpay',
  status: 'open',
  paymentStatus: 'paid',
  fulfillmentStatus: 'unfulfilled',
  checkoutPaidAt: placed,
  deliveredAt: null,
  rto: false,
  clickedAt: new Date(placed.getTime() - 2 * HOUR),
  campaign: null,
  adSet: null,
  ad: null,
  customerName: 'Aman K.',
  ...over,
})

describe('attribution window: an ad click within 7 days', () => {
  it('counts an order placed 7 days after the click', () => {
    const r = classifyAdOrder(row({ clickedAt: new Date(placed.getTime() - 7 * 24 * HOUR) }))
    expect(r.state).toBe('sale')
  })

  it('leaves out an order placed more than 7 days after the click', () => {
    const r = classifyAdOrder(
      row({ clickedAt: new Date(placed.getTime() - 7 * 24 * HOUR - 60_000) }),
    )
    expect(r).toMatchObject({ state: 'excluded', reason: 'outside_window', netPaise: 0 })
  })

  it('leaves out a click recorded after the order (beyond a minute of clock drift)', () => {
    expect(classifyAdOrder(row({ clickedAt: new Date(placed.getTime() + 30_000) })).state).toBe(
      'sale',
    )
    expect(
      classifyAdOrder(row({ clickedAt: new Date(placed.getTime() + 5 * 60_000) })).reason,
    ).toBe('outside_window')
  })
})

describe('cash on delivery: pending until delivered', () => {
  const cod = { paymentMethod: 'cod', paymentStatus: 'unpaid', checkoutPaidAt: null }

  it('is pending while on its way', () => {
    const r = classifyAdOrder(row({ ...cod, fulfillmentStatus: 'shipped' }))
    expect(r).toEqual({ state: 'pending', reason: null, netPaise: 0, pendingPaise: 8_999_00 })
  })

  it('becomes a sale once delivered', () => {
    expect(classifyAdOrder(row({ ...cod, fulfillmentStatus: 'delivered' }))).toMatchObject({
      state: 'sale',
      netPaise: 8_999_00,
    })
    expect(classifyAdOrder(row({ ...cod, deliveredAt: placed })).state).toBe('sale')
  })

  it('becomes a sale once the cash is marked paid', () => {
    expect(classifyAdOrder(row({ ...cod, paymentStatus: 'paid' })).state).toBe('sale')
  })

  it('never counts when it comes back (RTO)', () => {
    expect(
      classifyAdOrder(row({ ...cod, rto: true, fulfillmentStatus: 'returned' })),
    ).toMatchObject({ state: 'excluded', reason: 'rto' })
  })

  it('counts a prepaid order as soon as it is paid, pending before', () => {
    expect(classifyAdOrder(row()).state).toBe('sale')
    expect(
      classifyAdOrder(row({ paymentStatus: 'unpaid', checkoutPaidAt: null, paymentMethod: 'upi' }))
        .state,
    ).toBe('pending')
  })
})

describe('refunds and cancellations', () => {
  it('takes refunds off the sale', () => {
    const r = classifyAdOrder(row({ refundedPaise: 2_000_00, paymentStatus: 'partially_refunded' }))
    expect(r).toMatchObject({ state: 'sale', netPaise: 6_999_00 })
  })

  it('leaves out a fully refunded order', () => {
    const r = classifyAdOrder(row({ refundedPaise: 8_999_00, paymentStatus: 'refunded' }))
    expect(r).toMatchObject({ state: 'excluded', reason: 'refunded' })
  })

  it('leaves out the replaced share of a replacement order', () => {
    expect(classifyAdOrder(row({ carriedOverPaise: 5_000_00 })).netPaise).toBe(3_999_00)
  })

  it('never counts a cancelled order, paid or not', () => {
    expect(classifyAdOrder(row({ status: 'cancelled' }))).toMatchObject({
      state: 'excluded',
      reason: 'cancelled',
    })
  })
})

describe('matching an ad click to a Meta campaign', () => {
  const names = {
    campaigns: [
      { id: '120001', name: 'Retargeting · Claw video' },
      { id: '120002', name: 'TOFU · Claw video' },
    ],
    adsets: [{ id: '230001', name: 'Visited 30 days', campaignId: '120001' }],
    ads: [{ id: '340001', name: 'Claw 15 s video', adsetId: '230001', campaignId: '120001' }],
  }

  it('matches by the ad id first (it names its ad set and campaign)', () => {
    expect(matchCampaign({ campaign: 'something else', adSet: null, ad: '340001' }, names)).toEqual(
      {
        campaignId: '120001',
        adsetId: '230001',
        adId: '340001',
      },
    )
  })

  it('matches a campaign by name, ignoring case and spaces', () => {
    expect(
      matchCampaign({ campaign: '  tofu · claw video ', adSet: null, ad: null }, names).campaignId,
    ).toBe('120002')
  })

  it('matches an id with letters exactly, without lowering its case', () => {
    const mixed = {
      campaigns: [{ id: 'C1', name: 'Mixed' }],
      adsets: [{ id: 'C1-S1', name: 'Set', campaignId: 'C1' }],
      ads: [{ id: 'C1-AdB', name: 'Ad B', adsetId: 'C1-S1', campaignId: 'C1' }],
    }
    expect(matchCampaign({ campaign: 'C1', adSet: 'C1-S1', ad: ' C1-AdB ' }, mixed)).toEqual({
      campaignId: 'C1',
      adsetId: 'C1-S1',
      adId: 'C1-AdB',
    })
  })

  it('matches nothing for unknown tags', () => {
    expect(matchCampaign({ campaign: 'diwali', adSet: null, ad: null }, names)).toEqual({
      campaignId: null,
      adsetId: null,
      adId: null,
    })
  })
})
