/** SOURCE OF TRUTH: noteReturnedUnits, noteRestockedUnits, noteUnitsSentAgain, noteReplacedByReturn, unitsForReturn
 * WHAT:  What a return, an exchange, a claim or a parcel that came back (RTO) does to the units on
 *        it: `returned`, back `in_stock` when restocked, `replaced` when a new item goes out, and
 *        with the customer again when the same item is sent back.
 * WHY:   Staff can scan which unit came back. Without a scan it is worked out only when there is
 *        no doubt (the claim's own serial, or every unit of the line came back); in doubt nothing
 *        moves, and `unitsForReturn` gives the choices. Stock and money are the return's job.
 * WHERE: returns/service.ts, rto.ts, resolve.ts, warranty.ts, replacement-order.ts.
 */
import { orderLine, returnRequest, returnRequestLine, serialUnit } from '@commerce/db'
import { and, eq, inArray, isNotNull, isNull, ne, sql } from 'drizzle-orm'
import type { StoreContext } from '../context'
import { lineLocation } from '../order/fulfillment-orders'
import { markUnitsReplaced } from './replaced'
import { type SerialStatus, serialKey } from './rules'
import { addEvents, SerialError, type SerialUnitRow, uniqueSerials } from './units'

type ReturnOf = { id: string; orderId: string; serialNumber: string | null }

/** A scan of what came back, and who did it. */
export type ReturnSerials = { serials?: readonly string[] | undefined; author: string | null }

type Line = { orderLineId: string; quantity: number; packed: number; cameBack: number }

/** The return's lines, with the units of each that came back on other returns. */
async function returnLines(ctx: StoreContext, returnId: string): Promise<Line[]> {
  const rows = await ctx.tx
    .select({
      orderLineId: returnRequestLine.orderLineId,
      quantity: returnRequestLine.quantity,
      packed: orderLine.fulfilledQuantity,
    })
    .from(returnRequestLine)
    .innerJoin(orderLine, eq(orderLine.id, returnRequestLine.orderLineId))
    .where(eq(returnRequestLine.returnRequestId, returnId))
  if (rows.length === 0) return []
  const others = await ctx.tx
    .select({
      id: returnRequestLine.orderLineId,
      n: sql<number>`sum(${returnRequestLine.quantity})::int`,
    })
    .from(returnRequestLine)
    .innerJoin(returnRequest, eq(returnRequest.id, returnRequestLine.returnRequestId))
    .where(
      and(
        inArray(
          returnRequestLine.orderLineId,
          rows.map((r) => r.orderLineId),
        ),
        ne(returnRequest.id, returnId),
        isNotNull(returnRequest.receivedAt),
        // The same item went to the customer again: it counts as theirs.
        sql`${returnRequest.resolution} is distinct from 'reship'`,
        isNull(returnRequest.sentBackAt),
      ),
    )
    .groupBy(returnRequestLine.orderLineId)
  return rows.map((r) => ({ ...r, cameBack: others.find((o) => o.id === r.orderLineId)?.n ?? 0 }))
}

/** Units recorded on these lines that this return could be about, locked. */
async function candidates(
  ctx: StoreContext,
  returnId: string,
  lines: readonly Line[],
  statuses: SerialStatus[],
): Promise<SerialUnitRow[]> {
  if (lines.length === 0) return []
  return ctx.tx
    .select()
    .from(serialUnit)
    .where(
      and(
        eq(serialUnit.storeId, ctx.storeId),
        inArray(
          serialUnit.orderLineId,
          lines.map((l) => l.orderLineId),
        ),
        inArray(serialUnit.status, statuses),
        // Another return already has it.
        sql`(${serialUnit.returnRequestId} is null or ${serialUnit.returnRequestId} = ${returnId})`,
      ),
    )
    .orderBy(serialUnit.id)
    .for('update')
}

/** Which units the return is about: scanned, the claim's serial, or all of a line that came back. */
async function identify(
  ctx: StoreContext,
  r: ReturnOf,
  statuses: SerialStatus[],
  serials?: readonly string[] | undefined,
): Promise<SerialUnitRow[]> {
  const lines = await returnLines(ctx, r.id)
  const units = await candidates(ctx, r.id, lines, statuses)
  const scanned = uniqueSerials(serials ?? [])
  if (scanned.size > 0) {
    const picked = [...scanned].map(([key, serial]) => {
      const unit = units.find((u) => u.serialKey === key)
      if (unit) return unit
      throw new SerialError(
        'SERIAL_NOT_ON_RETURN',
        `Serial ${serial} is not one of the units sent with this order.`,
        { storeId: ctx.storeId, serial },
      )
    })
    for (const l of lines) {
      const n = picked.filter((u) => u.orderLineId === l.orderLineId).length
      if (n <= l.quantity) continue
      throw new SerialError(
        'SERIAL_TOO_MANY',
        `This return is for ${l.quantity} ${l.quantity === 1 ? 'unit' : 'units'} of the item, but ${n} serials are picked.`,
        { storeId: ctx.storeId },
      )
    }
    return picked
  }
  const known = units.filter((u) => u.returnRequestId === r.id)
  if (known.length > 0) return known
  const claimed = units.filter((u) => u.serialKey === serialKey(r.serialNumber ?? ''))
  if (claimed.length === 1) return claimed
  return units.filter((u) => {
    const line = lines.find((l) => l.orderLineId === u.orderLineId)
    return line !== undefined && line.packed - line.cameBack <= line.quantity
  })
}

const idsOf = (units: readonly { id: string }[]) => units.map((u) => u.id)

/** The return arrived: its units are back with the shop, not in stock. */
export async function noteReturnedUnits(
  ctx: StoreContext,
  r: ReturnOf,
  input: ReturnSerials,
): Promise<void> {
  await markReturned(ctx, r, await identify(ctx, r, ['sold', 'replaced'], input.serials), input)
}

/** A unit replaced before it came back stays `replaced`; the event says it arrived. */
async function markReturned(
  ctx: StoreContext,
  r: ReturnOf,
  units: readonly SerialUnitRow[],
  input: { author: string | null },
): Promise<void> {
  if (units.length === 0) return
  await ctx.tx
    .update(serialUnit)
    .set({
      status: sql`case when ${serialUnit.status} = 'replaced' then 'replaced' else 'returned' end`,
      returnRequestId: r.id,
      updatedAt: new Date(),
    })
    .where(inArray(serialUnit.id, idsOf(units)))
  await addEvents(
    ctx,
    units.map((u) => ({
      serialUnitId: u.id,
      kind: 'returned' as const,
      orderId: r.orderId,
      returnRequestId: r.id,
      author: input.author,
    })),
  )
}

/** A parcel came back undelivered: the units that parcel carried. */
export async function noteRtoUnits(
  ctx: StoreContext,
  r: ReturnOf,
  fulfillmentOrderId: string | null,
): Promise<void> {
  const units = fulfillmentOrderId
    ? (await candidates(ctx, r.id, await returnLines(ctx, r.id), ['sold'])).filter(
        (u) => (u.fulfillmentOrderId ?? fulfillmentOrderId) === fulfillmentOrderId,
      )
    : await identify(ctx, r, ['sold'])
  await markReturned(ctx, r, units, { author: null })
}

/** The return's items went back in stock, so its units did too. */
export async function noteRestockedUnits(
  ctx: StoreContext,
  r: ReturnOf,
  input: ReturnSerials,
): Promise<void> {
  // In doubt when it arrived, or received before serials: a scan now settles it.
  const units = await identify(ctx, r, ['sold', 'returned', 'replaced'], input.serials)
  for (const u of units) {
    const locationId = u.orderLineId ? await lineLocation(ctx, u.orderLineId) : undefined
    await ctx.tx
      .update(serialUnit)
      .set({
        status: 'in_stock',
        returnRequestId: r.id,
        ...(locationId ? { locationId } : {}),
        updatedAt: new Date(),
      })
      .where(eq(serialUnit.id, u.id))
  }
  await addEvents(
    ctx,
    units.map((u) => ({
      serialUnitId: u.id,
      kind: 'restocked' as const,
      orderId: r.orderId,
      returnRequestId: r.id,
      author: input.author,
    })),
  )
}

/**
 * The same items go to the customer again (an RTO sent out once more, a claim's repaired item):
 * the return's units are theirs again. One sold to somebody else since is left alone.
 */
export async function noteUnitsSentAgain(
  ctx: StoreContext,
  r: Pick<ReturnOf, 'id' | 'orderId'>,
  author: string | null,
): Promise<void> {
  const back = await ctx.tx
    .update(serialUnit)
    // The return is over, so a later one can be about this unit again.
    .set({ status: 'sold', orderId: r.orderId, returnRequestId: null, updatedAt: new Date() })
    .where(
      and(
        eq(serialUnit.storeId, ctx.storeId),
        eq(serialUnit.returnRequestId, r.id),
        inArray(serialUnit.status, ['returned', 'in_stock']),
      ),
    )
    .returning({ id: serialUnit.id })
  await addEvents(
    ctx,
    back.map((u) => ({
      serialUnitId: u.id,
      kind: 'packed' as const,
      orderId: r.orderId,
      returnRequestId: r.id,
      author,
    })),
  )
}

/** An exchange or a claim sends a new item: the units of that return are replaced. */
export async function noteReplacedByReturn(
  ctx: StoreContext,
  r: ReturnOf,
  newOrderId: string,
  author: string | null,
): Promise<void> {
  const units = await identify(ctx, r, ['sold', 'returned'])
  await markUnitsReplaced(ctx, {
    oldOrderId: r.orderId,
    newOrderId,
    units,
    returnRequestId: r.id,
    author,
  })
}

/** The units a return could be about, and whether staff have to say which came back. */
export async function unitsForReturn(
  ctx: StoreContext,
  returnId: string,
): Promise<{
  units: {
    id: string
    orderLineId: string | null
    serial: string
    status: SerialStatus
    onThisReturn: boolean
  }[]
  /** More units than the return says and no serial on the claim: ask staff to scan. */
  mustPick: boolean
  /** How many units the return is for. */
  quantity: number
}> {
  const [r] = await ctx.tx
    .select()
    .from(returnRequest)
    .where(and(eq(returnRequest.id, returnId), eq(returnRequest.storeId, ctx.storeId)))
  if (!r) return { units: [], mustPick: false, quantity: 0 }
  const statuses: SerialStatus[] = ['sold', 'returned', 'replaced']
  const lines = await returnLines(ctx, r.id)
  const all = await candidates(ctx, r.id, lines, statuses)
  const worked = new Set(idsOf(await identify(ctx, r, statuses)))
  return {
    units: all.map((u) => ({
      id: u.id,
      orderLineId: u.orderLineId,
      serial: u.serial,
      status: u.status,
      onThisReturn: worked.has(u.id),
    })),
    mustPick: all.length > 0 && worked.size === 0,
    quantity: lines.reduce((n, l) => n + l.quantity, 0),
  }
}
