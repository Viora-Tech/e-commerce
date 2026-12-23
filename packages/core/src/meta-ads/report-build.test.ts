import { describe, expect, it } from 'vitest'
import type { AdOrderRow } from './attribution'
import {
  type AdDayRow,
  campaignSummaries,
  dailySeries,
  figuresOf,
  leftOut,
  matchOrders,
  namesOf,
} from './report-build'

const day = (d: string, over: Partial<AdDayRow> = {}): AdDayRow => ({
  day: d,
  campaignId: 'c1',
  campaignName: 'Retargeting',
  adsetId: 's1',
  adsetName: 'Visited',
  adId: 'a1',
  adName: 'Claw 15 s',
  spendMinor: 1_000_00,
  clicks: 100,
  linkClicks: 80,
  metaPurchases: 2,
  ...over,
})

const at = (iso: string) => new Date(iso)
const order = (over: Partial<AdOrderRow>): AdOrderRow => ({
  id: 'o',
  number: 1,
  placedAt: at('2026-12-20T06:00:00Z'),
  totalPaise: 2_000_00,
  carriedOverPaise: null,
  refundedPaise: 0,
  paymentMethod: 'razorpay',
  status: 'open',
  paymentStatus: 'paid',
  fulfillmentStatus: 'unfulfilled',
  checkoutPaidAt: at('2026-12-20T06:00:00Z'),
  deliveredAt: null,
  rto: false,
  clickedAt: at('2026-12-19T06:00:00Z'),
  campaign: 'c1',
  adSet: null,
  ad: null,
  customerName: null,
  ...over,
})

describe('Ads results figures', () => {
  const rows = [day('2026-12-19'), day('2026-12-20')]
  const names = namesOf(rows, [])
  const orders = matchOrders(
    [
      order({ id: 'paid' }),
      order({ id: 'refund', refundedPaise: 500_00, paymentStatus: 'partially_refunded' }),
      order({ id: 'cod', paymentMethod: 'cod', paymentStatus: 'unpaid', checkoutPaidAt: null }),
      order({ id: 'cancel', status: 'cancelled' }),
      order({ id: 'rto', rto: true }),
      order({ id: 'other', campaign: 'unknown' }),
    ],
    names,
  )

  it('sums spend with GST, sales after refunds, pending COD apart', () => {
    const f = figuresOf(
      rows,
      orders.filter((o) => o.campaignId === 'c1'),
    )
    expect(f.spendPaise).toBe(2_000_00)
    expect(f.spendWithGstPaise).toBe(2_360_00)
    expect(f.orders).toBe(2)
    expect(f.salesPaise).toBe(3_500_00)
    expect(f.pendingOrders).toBe(1)
    expect(f.pendingPaise).toBe(2_000_00)
    expect(f.metaPurchases).toBe(4)
    expect(f.returnPerRupee).toBe(1.48)
    expect(f.costPerOrderPaise).toBe(1_180_00)
  })

  it('says what it left out', () => {
    expect(leftOut(orders)).toEqual({ cancelled: 1, rto: 1, outside_window: 0, refunded: 0 })
  })

  it('gives each campaign a hint from the last 7 days only', () => {
    const [c] = campaignSummaries({
      rows,
      orders,
      hintRows: rows,
      hintOrders: orders,
      campaigns: [
        {
          campaignId: 'c1',
          name: 'Retargeting · Claw video',
          status: 'ACTIVE',
          dailyBudgetMinor: 300_00,
          objective: 'OUTCOME_SALES',
          startedAt: null,
        },
      ],
    })
    // Two orders in 7 days: not enough to say.
    expect(c).toMatchObject({ name: 'Retargeting · Claw video', hint: 'not_enough', ads: 1 })
  })

  it('draws every day of the range, sales on the day the order was placed (India time)', () => {
    const s = dailySeries(['2026-12-19', '2026-12-20', '2026-12-21'], rows, orders, (d) =>
      d.toISOString().slice(0, 10),
    )
    expect(s).toEqual([
      { day: '2026-12-19', salesPaise: 0, spendWithGstPaise: 1_180_00 },
      { day: '2026-12-20', salesPaise: 5_500_00, spendWithGstPaise: 1_180_00 },
      { day: '2026-12-21', salesPaise: 0, spendWithGstPaise: 0 },
    ])
  })
})
