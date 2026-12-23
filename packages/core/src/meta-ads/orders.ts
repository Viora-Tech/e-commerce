/** SOURCE OF TRUTH: the orders behind Ads results — WHAT: every order of a date range that kept a Meta ad click, with its refunds, RTO and payment state / WHY: one read the overview, the campaign list and the campaign page share; `classifyAdOrder` decides what counts */
import { dayStart } from '@commerce/dates'
import { customer, order, refund, shipment } from '@commerce/db'
import { and, eq, gte, lt, ne, sql } from 'drizzle-orm'
import type { StoreContext } from '../context'
import type { AdOrderRow } from './attribution'
import { shiftDay } from './days'

/** A day range in the shop's time zone, both days included (`YYYY-MM-DD`). */
export type DayRange = { from: string; to: string }

const click = (key: string) => sql<string | null>`${order.attribution}->'adClick'->>${key}`

/**
 * Orders placed in `range` (India time) whose click was a Meta ad (`paid_social`). Drafts and
 * test orders never; cancelled and returned ones are read too, so the page can say what it
 * left out. Uses `order_store_placed` for the range.
 */
export async function loadAdOrders(
  ctx: StoreContext,
  range: DayRange,
  timeZone?: string,
): Promise<AdOrderRow[]> {
  const start = dayStart(range.from, timeZone)
  const end = dayStart(shiftDay(range.to, 1), timeZone)
  const rows = await ctx.tx
    .select({
      id: order.id,
      number: order.number,
      placedAt: order.placedAt,
      totalPaise: order.totalPaise,
      carriedOverPaise: order.carriedOverPaise,
      refundedPaise: sql<number>`coalesce((
        select sum(${refund.amountPaise}) from ${refund}
        where ${refund.orderId} = ${order.id} and ${refund.status} in ('processed', 'manual')
      ), 0)::int`,
      paymentMethod: order.paymentMethod,
      status: order.status,
      paymentStatus: order.paymentStatus,
      fulfillmentStatus: order.fulfillmentStatus,
      checkoutPaidAt: order.checkoutPaidAt,
      deliveredAt: order.deliveredAt,
      rto: sql<boolean>`exists (
        select 1 from ${shipment}
        where ${shipment.orderId} = ${order.id} and ${shipment.status} = 'rto'
      )`,
      clickedAt: click('at'),
      campaign: click('campaign'),
      adSet: click('adSet'),
      ad: click('ad'),
      customerName: customer.name,
    })
    .from(order)
    .leftJoin(customer, eq(customer.id, order.customerId))
    .where(
      and(
        eq(order.storeId, ctx.storeId),
        gte(order.placedAt, start),
        lt(order.placedAt, end),
        ne(order.status, 'draft'),
        eq(order.isTest, false),
        sql`${order.attribution}->'adClick'->>'channel' = 'paid_social'`,
      ),
    )
  return rows
    .filter((r): r is typeof r & { clickedAt: string } => Boolean(r.clickedAt))
    .map((r) => ({
      ...r,
      refundedPaise: Number(r.refundedPaise),
      clickedAt: new Date(r.clickedAt),
    }))
    .filter((r) => !Number.isNaN(r.clickedAt.getTime()))
}
