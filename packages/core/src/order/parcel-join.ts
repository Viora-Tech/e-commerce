/** SOURCE OF TRUTH: joinFulfillmentOrders, joinableParcelIds
 * WHAT:  "Ship together": an order's unshipped parcels become one, so it is booked once, with
 *        one label. The inverse of parcel-split.ts.
 * WHY:   Pre-order items get a parcel of their own when the order is placed, and staff can split
 *        one; when everything has arrived, two parcels meant two courier charges (order #2593,
 *        owner, 20 Dec 2026).
 * WHERE: shipments.joinParcels (the order page's parcels card); `joinableParcelIds` feeds
 *        `orders.get` (`partShipping.shipTogether`), so the button shows only when this accepts.
 *        Units keep their location, so no stock moves. The first parcel stays and is open; the
 *        emptied ones are cancelled without items, as an order edit leaves them
 *        (`settleEditedParcels`), and are shown nowhere.
 */
import {
  fulfillmentOrder,
  fulfillmentOrderLine,
  order,
  orderLine,
  orderNote,
  type StoreTx,
  shipment,
} from '@commerce/db'
import { and, asc, eq, inArray, ne, sql } from 'drizzle-orm'
import type { StoreContext } from '../context'
import { CommerceError } from '../errors'
import { joinParcelRoutes, savedRouteKey } from '../shipping/delivery-options/join-routes'
import { linesAvailability } from './parcel-availability'
import {
  type JoinBlock,
  type JoinParcel,
  joinableParcels,
  joinBlock,
  joinedMoney,
  NO_SHARES,
  type Shelf,
} from './parcel-join-rules'

const BLOCK_MESSAGE: Record<JoinBlock, string> = {
  too_few: 'Pick at least two parcels to ship together.',
  gone: 'One of these parcels no longer exists. Refresh the order.',
  shipped: 'One of these parcels is already packed or has a label.',
  held: 'One of these parcels is on hold. Release the hold first.',
  needs_transfer: 'One of these parcels waits for stock to be moved to its location.',
  invoiced: 'One of these parcels already has a GST invoice, so it ships on its own.',
  different_place:
    'These parcels leave from different places or are billed under different GSTINs.',
  different_courier: 'These parcels were given different couriers at checkout, so they ship apart.',
  not_arrived: 'Some of the items have not arrived yet.',
}

type ParcelRow = typeof fulfillmentOrder.$inferSelect
type LineRow = {
  id: string
  fulfillmentOrderId: string
  orderLineId: string
  variantId: string
  quantity: number
  fulfilledQuantity: number
}

/** The order's parcels and their lines; `lock` keeps bookings and edits out until commit. */
async function loadParcels(
  tx: StoreTx,
  orderId: string,
  lock: boolean,
): Promise<{ parcels: ParcelRow[]; lines: LineRow[] }> {
  const parcelRows = tx
    .select()
    .from(fulfillmentOrder)
    .where(eq(fulfillmentOrder.orderId, orderId))
    .orderBy(asc(fulfillmentOrder.position))
  const parcels = lock ? await parcelRows.for('update') : await parcelRows
  const lineRows = tx
    .select({
      id: fulfillmentOrderLine.id,
      fulfillmentOrderId: fulfillmentOrderLine.fulfillmentOrderId,
      orderLineId: fulfillmentOrderLine.orderLineId,
      variantId: orderLine.variantId,
      quantity: fulfillmentOrderLine.quantity,
      fulfilledQuantity: fulfillmentOrderLine.fulfilledQuantity,
    })
    .from(fulfillmentOrderLine)
    .innerJoin(orderLine, eq(orderLine.id, fulfillmentOrderLine.orderLineId))
    .where(eq(orderLine.orderId, orderId))
    .orderBy(asc(fulfillmentOrderLine.id))
  const lines = lock ? await lineRows.for('update', { of: fulfillmentOrderLine }) : await lineRows
  return { parcels, lines }
}

/** What the rules judge: each parcel with its label and invoice, and the shelf. */
async function joinFacts(
  tx: StoreTx,
  orderId: string,
  parcels: readonly ParcelRow[],
  lines: readonly LineRow[],
): Promise<{ facts: JoinParcel[]; shelf: Shelf }> {
  const labels = await tx
    .select({ parcelId: shipment.fulfillmentOrderId })
    .from(shipment)
    .where(and(eq(shipment.orderId, orderId), ne(shipment.status, 'cancelled')))
  // The GST invoices app's own table, read by name (core does not depend on apps).
  const invoices = await tx.execute<{ parcel_id: string }>(sql`
    select fulfillment_order_id as parcel_id from invoice
    where order_id = ${orderId} and kind = 'tax_invoice' and status = 'issued'
      and fulfillment_order_id is not null`)
  const [saved] = await tx
    .select({ shipping: order.shipping })
    .from(order)
    .where(eq(order.id, orderId))
  const delivery = saved?.shipping?.delivery
  const invoiced = new Set([...invoices].map((i) => i.parcel_id))
  const facts = parcels.map((p) => ({
    ...p,
    held: p.heldAt !== null,
    // A label with no parcel carries the whole order.
    shipped: labels.some((l) => l.parcelId === null || l.parcelId === p.id),
    invoiced: invoiced.has(p.id),
    routeKey: savedRouteKey(delivery, p),
    lines: lines.filter((l) => l.fulfillmentOrderId === p.id),
  }))
  /* The shelf by the "can ship now" check (`linesAvailability`), asked once per variant and place
     for all the order's unsent units there: two lines of one product never count a unit twice. */
  const asks = new Map<string, { orderLineId: string; quantity: number; locationId: string }>()
  for (const { locationId, ...p } of facts.filter((f) => OPEN.has(f.status))) {
    for (const l of p.lines) {
      const key = `${l.variantId}:${locationId}`
      const quantity = (asks.get(key)?.quantity ?? 0) + l.quantity - l.fulfilledQuantity
      asks.set(key, { orderLineId: l.orderLineId, quantity, locationId })
    }
  }
  const found = await linesAvailability(tx, [...asks.values()])
  const onShelf = new Map([...asks.keys()].map((key, i) => [key, found[i]?.inStock ?? 0]))
  return {
    facts,
    shelf: (variantId, locationId) => onShelf.get(`${variantId}:${locationId}`) ?? 0,
  }
}

const OPEN: ReadonlySet<string> = new Set(['open', 'on_hold'])

/** The parcels "Ship together" can join right now; null when fewer than two can. */
export async function joinableParcelIds(tx: StoreTx, orderId: string): Promise<string[] | null> {
  const { parcels, lines } = await loadParcels(tx, orderId, false)
  if (parcels.filter((p) => OPEN.has(p.status)).length < 2) return null
  const { facts, shelf } = await joinFacts(tx, orderId, parcels, lines)
  const ids = joinableParcels(facts, shelf)
  return ids.length > 1 ? ids : null
}

/**
 * Joins the named parcels into the first of them. Locks the order first, as a booking does, then
 * its parcels, and checks everything again: a second click finds the emptied parcel gone, and a
 * join after a booking finds its label.
 */
export async function joinFulfillmentOrders(
  ctx: StoreContext,
  orderId: string,
  fulfillmentOrderIds: readonly string[],
  opts: {
    /** Staff email, for the timeline note. */
    author?: string | undefined
  } = {},
): Promise<{ parcelId: string }> {
  const [o] = await ctx.tx
    .select({ status: order.status, importedFrom: order.importedFrom, shipping: order.shipping })
    .from(order)
    .where(eq(order.id, orderId))
    .for('update')
  if (!o) throw new CommerceError('not_found', 'This order no longer exists.')
  if (o.status === 'draft' || o.status === 'cancelled' || o.importedFrom) {
    throw new CommerceError('invalid_state', 'This order cannot be shipped from here.')
  }
  const wanted = new Set(fulfillmentOrderIds)
  const { parcels, lines } = await loadParcels(ctx.tx, orderId, true)
  const { facts, shelf } = await joinFacts(ctx.tx, orderId, parcels, lines)
  const picked = facts.filter((p) => wanted.has(p.id))
  const block = picked.length < wanted.size ? 'gone' : joinBlock(picked, shelf)
  if (block) throw new CommerceError('invalid_state', BLOCK_MESSAGE[block])
  const [kept, ...emptied] = parcels.filter((p) => wanted.has(p.id))
  if (!kept) throw new CommerceError('invalid_state', BLOCK_MESSAGE.gone)
  const emptiedIds = emptied.map((p) => p.id)
  const others = parcels.filter((p) => !wanted.has(p.id) && p.status !== 'cancelled')

  await moveLines(ctx, kept.id, lines, emptiedIds)
  await ctx.tx
    .update(fulfillmentOrder)
    .set({ ...NO_SHARES, status: 'cancelled', updatedAt: new Date() })
    .where(inArray(fulfillmentOrder.id, emptiedIds))
  await ctx.tx
    .update(fulfillmentOrder)
    .set({
      ...joinedMoney([kept, ...emptied], others.length === 0),
      // Everything is on the shelf: a pre-order parcel no longer waits.
      status: 'open',
      // The later window: the goods that came last decide when it arrives.
      deliveryEstimate:
        [kept, ...emptied]
          .flatMap((p) => p.deliveryEstimate ?? [])
          .toSorted((a, b) => b.latest.localeCompare(a.latest))[0] ?? null,
      updatedAt: new Date(),
    })
    .where(eq(fulfillmentOrder.id, kept.id))
  // Cancelled labels follow the goods, so booking again tells the shopper their number changed.
  await ctx.tx
    .update(shipment)
    .set({ fulfillmentOrderId: kept.id })
    .where(inArray(shipment.fulfillmentOrderId, emptiedIds))
  await moveInvoiceDrafts(ctx, kept.id, emptiedIds)

  // The entries checkout saved per parcel (all with the same courier) become one.
  if (o.shipping?.delivery) {
    const ref = (p: ParcelRow) => ({
      id: p.id,
      locationId: p.locationId,
      status: p.status,
      variantIds: lines.filter((l) => l.fulfillmentOrderId === p.id).map((l) => l.variantId),
    })
    const delivery = joinParcelRoutes(o.shipping.delivery, {
      keptId: kept.id,
      joined: [kept, ...emptied].map(ref),
      others: others.map(ref),
    })
    await ctx.tx
      .update(order)
      .set({ shipping: { ...o.shipping, delivery } })
      .where(eq(order.id, orderId))
  }
  const units = picked.flatMap((p) => p.lines).reduce((n, l) => n + l.quantity, 0)
  await ctx.tx.insert(orderNote).values({
    storeId: ctx.storeId,
    orderId,
    body: `Ships together: ${picked.length} parcels joined into one with ${units} items, for one label.`,
    author: opts.author ?? null,
  })
  return { parcelId: kept.id }
}

/** Every line of the emptied parcels moves to `keptId`; units of one order line become one row. */
async function moveLines(
  ctx: StoreContext,
  keptId: string,
  lines: readonly LineRow[],
  emptiedIds: readonly string[],
): Promise<void> {
  const rowOf = new Map(
    lines.filter((l) => l.fulfillmentOrderId === keptId).map((l) => [l.orderLineId, l.id]),
  )
  for (const line of lines.filter((l) => emptiedIds.includes(l.fulfillmentOrderId))) {
    const into = rowOf.get(line.orderLineId)
    if (into) {
      await ctx.tx
        .update(fulfillmentOrderLine)
        .set({ quantity: sql`${fulfillmentOrderLine.quantity} + ${line.quantity}` })
        .where(eq(fulfillmentOrderLine.id, into))
      await ctx.tx.delete(fulfillmentOrderLine).where(eq(fulfillmentOrderLine.id, line.id))
    } else {
      await ctx.tx
        .update(fulfillmentOrderLine)
        .set({ fulfillmentOrderId: keptId })
        .where(eq(fulfillmentOrderLine.id, line.id))
      rowOf.set(line.orderLineId, line.id)
    }
  }
}

/**
 * Unnumbered GST invoices waiting in the queue: one draft stays, on the joined parcel; the rest
 * go. The caller rebuilds it from the order (`rebuildOrderDrafts`); issuing one does so anyway.
 */
async function moveInvoiceDrafts(
  ctx: StoreContext,
  keptId: string,
  emptiedIds: readonly string[],
): Promise<void> {
  const ids = sql.join(
    [keptId, ...emptiedIds].map((id) => sql`${id}`),
    sql`, `,
  )
  const drafts = await ctx.tx.execute<{ id: string }>(sql`
    select id from invoice
    where fulfillment_order_id in (${ids}) and kind = 'tax_invoice' and status = 'draft'
    order by (fulfillment_order_id = ${keptId}) desc, created_at`)
  const [stays, ...extra] = [...drafts].map((d) => d.id)
  if (!stays) return
  for (const id of extra) await ctx.tx.execute(sql`delete from invoice where id = ${id}`)
  await ctx.tx.execute(sql`update invoice set fulfillment_order_id = ${keptId} where id = ${stays}`)
}
