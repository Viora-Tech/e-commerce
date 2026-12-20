import {
  applyPaymentStatus,
  balanceOwed,
  CommerceError,
  connectedProviderById,
  type FulfilOrderInput,
  fulfilOrderLines,
  type ManualCollection,
  OPEN_ATTEMPT_STATUSES,
  OrderNotFound,
  recomputeOrderStatuses,
  recordBalancePaid,
  SerialError,
  TrackingNumberOnAnotherOrder,
  withManualCollection,
} from '@commerce/core'
import type { StoreTx } from '@commerce/db'
import { order, payment, refund } from '@commerce/db'
import type { ShippingRegistry } from '@commerce/shipping'
import { ORPCError } from '@orpc/server'
import { and, asc, count, desc, eq, gt, inArray, lt, ne, notInArray, sql, sum } from 'drizzle-orm'
import { serialRefusal } from './serials.service'
import { loadShippingSettings } from './shipping.service'

/** The orders either side of this one by number, for the header's arrows. */
export async function orderNeighbours(tx: StoreTx, id: string) {
  const [current] = await tx.select({ number: order.number }).from(order).where(eq(order.id, id))
  if (!current) return { previous: null, next: null }
  const [previous] = await tx
    .select({ id: order.id, number: order.number })
    .from(order)
    .where(lt(order.number, current.number))
    .orderBy(desc(order.number))
    .limit(1)
  const [next] = await tx
    .select({ id: order.id, number: order.number })
    .from(order)
    .where(gt(order.number, current.number))
    .orderBy(asc(order.number))
    .limit(1)
  return { previous: previous ?? null, next: next ?? null }
}

/**
 * The customer's orders as their own page counts them: every placed one, imported and cancelled
 * ones too, never a draft or a test order.
 */
const customersOrders = (customerId: string) =>
  and(eq(order.customerId, customerId), ne(order.status, 'draft'), eq(order.isTest, false))

/** How many orders this customer has placed, so the detail page can say "2nd of 3 orders". */
export async function customerOrderCount(tx: StoreTx, customerId: string | null): Promise<number> {
  if (!customerId) return 0
  const [row] = await tx.select({ total: count() }).from(order).where(customersOrders(customerId))
  return row?.total ?? 0
}

/**
 * Which order this one is in that customer's history (1 = their first). Compared with the row's
 * own time inside Postgres: a JS Date keeps milliseconds, the column microseconds, so an order
 * placed here was later than itself and never counted (a 2nd order read "First order").
 */
export async function customerOrderIndex(
  tx: StoreTx,
  o: { id: string; customerId: string | null },
): Promise<number> {
  if (!o.customerId) return 0
  const [row] = await tx
    .select({ total: count() })
    .from(order)
    .where(
      and(
        customersOrders(o.customerId),
        sql`(${order.placedAt}, ${order.id}) <= (select x.placed_at, x.id from "order" x where x.id = ${o.id})`,
      ),
    )
  return row?.total ?? 0
}

/**
 * A courier named by hand ("Delhivery" from the pack form's list) that is one of the store's
 * connected courier apps, matched by its id or name in any case: that app's id, so the AWB is
 * saved under it and the tracking poll and Cancel follow it. Saved under the bare name, #2462
 * (22 Nov 2026) sat at "Label created" a week after Delhivery delivered it. Undefined otherwise.
 */
export async function connectedCourierApp(
  tx: StoreTx,
  storeId: string,
  registry: ShippingRegistry,
  secret: string,
  courier: string | undefined,
): Promise<string | undefined> {
  const name = courier?.trim().toLowerCase()
  if (!name) return undefined
  const id = registry
    .ids()
    .find((i) => i.toLowerCase() === name || registry.get(i)?.label.toLowerCase() === name)
  if (!id) return undefined
  const settings = await loadShippingSettings(tx, storeId)
  return connectedProviderById(registry, settings, secret, id) ? id : undefined
}

export async function fulfilOrder(tx: StoreTx, storeId: string, input: FulfilOrderInput) {
  return fulfilOrderLines({ tx, storeId }, input).catch(fulfilRpcError)
}

/**
 * A packing refusal as the admin reads it. A tracking number already on another order is a
 * CONFLICT carrying that order, so the pack form and the bulk dialog name it (and point at "Same
 * box as #A"); every other rule is a plain BAD_REQUEST, which the bulk dialog counts as skipped.
 */
export function fulfilRpcError(err: unknown): never {
  if (err instanceof TrackingNumberOnAnotherOrder) {
    throw new ORPCError('CONFLICT', {
      message: err.message,
      data: {
        reason: 'awb_on_another_order',
        waybill: err.waybill,
        orderId: err.otherOrderId,
        orderNumber: err.otherOrderNumber,
        live: err.live,
      },
    })
  }
  if (err instanceof SerialError) serialRefusal(err)
  if (err instanceof CommerceError) throw new ORPCError('BAD_REQUEST', { message: err.message })
  throw err
}

type OrderBalance = {
  /** Sum of payments the gateway has actually taken. */
  capturedPaise: number
  /** Taken but not yet captured (a gateway hold, or cash still to collect). */
  pendingPaise: number
  refundedPaise: number
  /** What the shopper still owes: total minus captured, plus anything returned. */
  balancePaise: number
}

/** The money summary under the totals: paid by customer, and what is left. */
/**
 * What the customer still owes (positive) or is owed back (negative). A refund settles an
 * overpayment (an edit that lowered the total) but never puts the customer back in debt: money
 * sent back from the Refund button, without changing the order, leaves nothing to collect.
 */
function balanceOf(totalPaise: number, capturedPaise: number, refundedPaise: number) {
  const due = totalPaise - capturedPaise
  return due >= 0 ? due : Math.min(0, due + refundedPaise)
}

export async function orderBalance(
  tx: StoreTx,
  orderId: string,
  totalPaise: number,
): Promise<OrderBalance> {
  const rows = await tx.select().from(payment).where(eq(payment.orderId, orderId))
  // A payment refunded in full is `refunded`, but it was taken: it still counts as received
  // (the refund is `refundedPaise`), or a cancelled, refunded order reads as owing its total.
  const capturedPaise = rows
    .filter((p) => p.status === 'captured' || p.status === 'refunded')
    .reduce((sum, p) => sum + p.amountPaise, 0)
  const pendingPaise = rows
    .filter((p) => p.status === 'pending')
    .reduce((sum, p) => sum + p.amountPaise, 0)
  // Every payment's refunds in one query (the same rows `refundedPaise` adds up per payment).
  const ids = rows.map((p) => p.id)
  const [refunded] = ids.length
    ? await tx
        .select({ total: sum(refund.amountPaise) })
        .from(refund)
        .where(and(inArray(refund.paymentId, ids), ne(refund.status, 'failed')))
    : []
  const back = Number(refunded?.total ?? 0)
  return {
    capturedPaise,
    pendingPaise,
    refundedPaise: back,
    balancePaise: balanceOf(totalPaise, capturedPaise, back),
  }
}

/**
 * Record money the merchant collected outside a gateway (cash on delivery, a
 * bank transfer they matched by hand). The pending payment row is captured so
 * the order and the payment never disagree; without one, a payment row is
 * created so the history still shows where the money came from. How it was
 * paid (method, UTR, day) is kept on the captured row (`checkout_session.collected`).
 */
export async function collectOrderPayment(
  tx: StoreTx,
  storeId: string,
  input: {
    orderId: string
    amountPaise: number
    method?: string | undefined
    collected?: ManualCollection | undefined
  },
) {
  const [current] = await tx.select().from(order).where(eq(order.id, input.orderId))
  // RLS hides other stores' orders; without this a payment row would be written against one.
  if (!current) throw new OrderNotFound(input.orderId, storeId)
  const ctx = { storeId, tx }
  // A deposit pre-order whose deposit is in: what is owed is the balance, settled as one.
  if (current.checkoutPaidAt && balanceOwed(current) > 0) {
    await recordBalancePaid(ctx, input.orderId, { method: input.method })
    await stampCollection(tx, input, 'balance')
    const [o] = await tx.select().from(order).where(eq(order.id, input.orderId))
    return { order: o ?? null, balance: true }
  }
  const pending = await tx
    .select()
    .from(payment)
    .where(
      and(
        eq(payment.orderId, input.orderId),
        eq(payment.purpose, 'order'),
        inArray(payment.status, [...OPEN_ATTEMPT_STATUSES]),
        // Cash on a COD order never captures the "pay online" gateway attempt left open beside it.
        current.paymentMethod === 'cod' ? eq(payment.provider, 'cod') : undefined,
      ),
    )
    .orderBy(desc(payment.attempt))
  const first = pending[0]
  if (first) {
    // Through the one capture path, so a capture on a cancelled order is flagged, not kept.
    await applyPaymentStatus(ctx, {
      paymentId: first.id,
      status: 'captured',
      providerPaymentId: null,
    })
    await stampCollection(tx, input, 'order', first.id)
  } else {
    // Never more than is still owed: an over-recorded order reads as paid twice over.
    const { balancePaise } = await orderBalance(tx, input.orderId, current.totalPaise)
    if (input.amountPaise > balancePaise) {
      throw new ORPCError('BAD_REQUEST', {
        message: 'That is more than is left to pay on this order.',
      })
    }
    // A partly paid order (an imported one, or part paid online) already has its one capture:
    // the rest collected by hand is a second capture on purpose, so it opts out of the
    // one-capture-per-order rule instead of failing on it (#2398, 23 Nov 2026).
    const [captured] = await tx
      .select({ id: payment.id })
      .from(payment)
      .where(
        and(
          eq(payment.orderId, input.orderId),
          eq(payment.status, 'captured'),
          eq(payment.multiCapture, false),
          eq(payment.refundNeeded, false),
          notInArray(payment.provider, ['gift_card', 'store_credit']),
        ),
      )
      .limit(1)
    await tx.insert(payment).values({
      storeId,
      orderId: input.orderId,
      provider: input.method ?? 'manual',
      providerRef: `manual_${input.orderId}_${Date.now()}`,
      status: 'captured',
      amountPaise: input.amountPaise,
      multiCapture: captured !== undefined,
      checkoutSession: input.collected ? withManualCollection(null, input.collected) : null,
    })
    await recomputeOrderStatuses(ctx, input.orderId)
  }
  const [o] = await tx.select().from(order).where(eq(order.id, input.orderId))
  return { order: o ?? null, balance: false }
}

/** Write how the merchant was paid onto the payment row that was just captured. */
async function stampCollection(
  tx: StoreTx,
  input: { orderId: string; collected?: ManualCollection | undefined },
  purpose: 'order' | 'balance',
  paymentId?: string,
) {
  if (!input.collected) return
  const [row] = await tx
    .select({ id: payment.id, checkoutSession: payment.checkoutSession })
    .from(payment)
    .where(
      paymentId
        ? eq(payment.id, paymentId)
        : and(
            eq(payment.orderId, input.orderId),
            eq(payment.purpose, purpose),
            eq(payment.status, 'captured'),
          ),
    )
    .orderBy(desc(payment.createdAt))
    .limit(1)
  if (!row) return
  await tx
    .update(payment)
    .set({ checkoutSession: withManualCollection(row.checkoutSession, input.collected) })
    .where(eq(payment.id, row.id))
}
