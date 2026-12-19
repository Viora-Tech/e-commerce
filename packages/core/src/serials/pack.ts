/** SOURCE OF TRUTH: assertPackSerials, recordPackedSerials, freeUnpackedSerials, serialsForParcel
 * WHAT:  Which units went into an order: checks the serials scanned for each line, marks those
 *        units `sold` on that line and parcel, and puts them back `in_stock` when it is unpacked.
 * WHY:   One sale per unit: rows are locked before they are read (an order is always locked
 *        first), so two people packing the same serial queue and the second is refused. The check
 *        runs before any write, and before a courier is called, so a bad scan never costs an AWB.
 *        Serials are optional: lines without any pack exactly as before.
 * WHERE: order/fulfil.ts, order/fulfillment-orders.ts (unpack), shipping/shipments.ts.
 *        A bundle line takes the serials of the items it is made from.
 */
import { fulfillmentOrder, fulfillmentOrderLine, orderLine, serialUnit } from '@commerce/db'
import { and, asc, eq, inArray, ne, sql } from 'drizzle-orm'
import type { StoreContext } from '../context'
import { bundlesOf } from '../inventory/shared-stock'
import { linkReplacementUnits } from './replaced'
import { cleanSerial } from './rules'
import {
  addEvents,
  findByKeys,
  notInStockMessage,
  orderNumber,
  SerialError,
  type SerialUnitRow,
  uniqueSerials,
  variantNames,
} from './units'

/** The serials scanned for each order line, and who scanned them. */
export type PackSerials = {
  lines: readonly { lineId: string; serials: readonly string[] }[]
  by: string | null
}

/** One item a line can take serials for: the line's own, or an item its bundle is made from. */
export type LineItem = {
  lineId: string
  variantId: string
  name: string
  sku: string | null
  /** Units of it in one unit of the line (2 for a twin pack). */
  perUnit: number
  quantity: number
  packedQuantity: number
  /** Units already recorded on this line. */
  recorded: SerialUnitRow[]
}

/** The order's lines whose items track serials, with the units recorded on them so far. */
export async function serialLines(ctx: StoreContext, orderId: string): Promise<LineItem[]> {
  const lines = await ctx.tx
    .select({
      id: orderLine.id,
      variantId: orderLine.variantId,
      quantity: orderLine.quantity,
      packed: orderLine.fulfilledQuantity,
    })
    .from(orderLine)
    .where(
      and(
        eq(orderLine.orderId, orderId),
        eq(orderLine.storeId, ctx.storeId),
        eq(orderLine.giftCard, false),
      ),
    )
    .orderBy(asc(orderLine.id))
  if (lines.length === 0) return []
  const bundles = await bundlesOf(
    ctx.tx,
    lines.map((l) => l.variantId),
  )
  const items = lines.flatMap((l) => {
    const parts = bundles.get(l.variantId)?.components ?? [{ variantId: l.variantId, quantity: 1 }]
    return parts.map((p) => ({ line: l, variantId: p.variantId, perUnit: p.quantity }))
  })
  const names = await variantNames(
    ctx,
    items.map((i) => i.variantId),
  )
  const tracked = items.filter((i) => names.get(i.variantId)?.tracks)
  if (tracked.length === 0) return []
  const recorded = await ctx.tx
    .select()
    .from(serialUnit)
    .where(
      and(
        inArray(
          serialUnit.orderLineId,
          tracked.map((i) => i.line.id),
        ),
        ne(serialUnit.status, 'in_stock'),
      ),
    )
    .orderBy(asc(serialUnit.soldAt), asc(serialUnit.id))
  return tracked.map((i) => ({
    lineId: i.line.id,
    variantId: i.variantId,
    name: names.get(i.variantId)?.name ?? '',
    sku: names.get(i.variantId)?.sku ?? null,
    perUnit: i.perUnit,
    quantity: i.line.quantity,
    packedQuantity: i.line.packed,
    recorded: recorded.filter((u) => u.orderLineId === i.line.id && u.variantId === i.variantId),
  }))
}

type Resolved = { unit: SerialUnitRow; lineId: string }

const orderName = async (ctx: StoreContext, orderId: string) => {
  const n = await orderNumber(ctx, orderId)
  return n === null ? 'This order' : `Order #${n}`
}

const needsText = (items: readonly LineItem[]) =>
  [...new Set(items.map((i) => i.name))].join(' or ')

/**
 * Reads and locks every scanned unit and refuses the first that cannot go out. `packing` is how
 * many units of each line this call packs. `onlyNew` (packing by hand) also refuses a serial
 * already on the line; a booking that is tried again leaves those as they are.
 */
async function resolve(
  ctx: StoreContext,
  orderId: string,
  input: PackSerials,
  packing: ReadonlyMap<string, number>,
  onlyNew: boolean,
): Promise<Resolved[]> {
  const scanned = input.lines.filter((l) => uniqueSerials(l.serials).size > 0)
  if (scanned.length === 0) return []
  const refuse = (
    code: ConstructorParameters<typeof SerialError>[0],
    message: string,
    serial?: string,
  ) => new SerialError(code, message, { storeId: ctx.storeId, serial })
  const [own] = await ctx.tx
    .select({ n: sql<number>`count(*)::int` })
    .from(orderLine)
    .where(
      and(
        eq(orderLine.orderId, orderId),
        inArray(orderLine.id, [...new Set(scanned.map((l) => l.lineId))]),
      ),
    )
  if ((own?.n ?? 0) !== new Set(scanned.map((l) => l.lineId)).size) {
    throw refuse('SERIAL_LINE_NOT_FOUND', 'That item is not on this order.')
  }
  const items = await serialLines(ctx, orderId)
  const keys = scanned.flatMap((l) => [...uniqueSerials(l.serials).keys()])
  const twice = keys.find((k, i) => keys.indexOf(k) !== i)
  const units = await findByKeys(ctx, keys, { lock: true })

  const out: Resolved[] = []
  for (const line of scanned) {
    const takes = items.filter((i) => i.lineId === line.lineId)
    // The product does not track serials: whatever was scanned for it is left out.
    if (takes.length === 0) continue
    const fresh = new Map<string, number>()
    for (const [key, raw] of uniqueSerials(line.serials)) {
      const serial = cleanSerial(raw)
      if (key === twice) {
        throw refuse('SERIAL_TWICE', `Serial ${serial} was scanned for two items.`, serial)
      }
      const same = units.filter((u) => u.serialKey === key)
      const unit = same.find((u) => takes.some((i) => i.variantId === u.variantId))
      if (!unit) {
        const other = same[0]
        if (!other) {
          throw refuse(
            'SERIAL_UNKNOWN',
            `Serial ${serial} is not in your serial numbers. Add it first, or pack without a serial.`,
            serial,
          )
        }
        const is = (await variantNames(ctx, [other.variantId])).get(other.variantId)?.name
        throw refuse(
          'SERIAL_WRONG_PRODUCT',
          `You scanned ${is} (${serial}). ${await orderName(ctx, orderId)} needs ${needsText(takes)}.`,
          serial,
        )
      }
      if (unit.status !== 'in_stock') {
        const here = unit.status === 'sold' && unit.orderLineId === line.lineId
        if (here && !onlyNew) continue
        throw refuse(
          unit.status === 'sold' ? 'SERIAL_ALREADY_SOLD' : 'SERIAL_NOT_IN_STOCK',
          here
            ? `Serial ${serial} is already packed in this order.`
            : await notInStockMessage(ctx, unit),
          serial,
        )
      }
      fresh.set(unit.variantId, (fresh.get(unit.variantId) ?? 0) + 1)
      out.push({ unit, lineId: line.lineId })
    }
    for (const item of takes) {
      const n = fresh.get(item.variantId) ?? 0
      const room =
        (item.packedQuantity + (packing.get(item.lineId) ?? 0)) * item.perUnit -
        item.recorded.length
      if (n > room) {
        throw refuse(
          'SERIAL_TOO_MANY',
          `You scanned ${n} serial${n === 1 ? '' : 's'} of ${item.name}, but ${Math.max(0, room)} ${room === 1 ? 'is' : 'are'} being packed.`,
        )
      }
    }
  }
  return out
}

/** Units of each line still to pack: of one parcel, or of the whole order. */
async function leftToPack(
  ctx: StoreContext,
  orderId: string,
  fulfillmentOrderId?: string | undefined,
): Promise<Map<string, number>> {
  const rows = fulfillmentOrderId
    ? await ctx.tx
        .select({
          id: fulfillmentOrderLine.orderLineId,
          left: sql<number>`${fulfillmentOrderLine.quantity} - ${fulfillmentOrderLine.fulfilledQuantity}`,
        })
        .from(fulfillmentOrderLine)
        .innerJoin(
          fulfillmentOrder,
          eq(fulfillmentOrder.id, fulfillmentOrderLine.fulfillmentOrderId),
        )
        .where(
          and(eq(fulfillmentOrder.id, fulfillmentOrderId), eq(fulfillmentOrder.orderId, orderId)),
        )
    : await ctx.tx
        .select({
          id: orderLine.id,
          left: sql<number>`${orderLine.quantity} - ${orderLine.fulfilledQuantity}`,
        })
        .from(orderLine)
        .where(eq(orderLine.orderId, orderId))
  return new Map(rows.map((r) => [r.id, Math.max(0, r.left)]))
}

/**
 * Refuses a bad scan before anything is booked or packed, and keeps the good units locked until
 * the transaction ends. `recordPackedSerials` then writes them.
 */
export async function assertPackSerials(
  ctx: StoreContext,
  orderId: string,
  input: PackSerials | undefined,
  opts: {
    fulfillmentOrderId?: string | undefined
    /** Units of each line this call packs; worked out from what is left when omitted. */
    packing?: ReadonlyMap<string, number> | undefined
    /** Packed by hand: a serial already on the line is refused, not left as it is. */
    onlyNew?: boolean
  } = {},
): Promise<void> {
  if (!input?.lines.some((l) => l.serials.length > 0)) return
  const packing = opts.packing ?? (await leftToPack(ctx, orderId, opts.fulfillmentOrderId))
  await resolve(ctx, orderId, input, packing, opts.onlyNew ?? false)
}

/**
 * Marks the scanned units sold on their order line, once the line's units are packed. Each goes
 * to the parcel that holds packed units without a serial yet, the booked one first.
 */
export async function recordPackedSerials(
  ctx: StoreContext,
  orderId: string,
  input: PackSerials | undefined,
  fulfillmentOrderId?: string | undefined,
): Promise<void> {
  if (!input?.lines.some((l) => l.serials.length > 0)) return
  const resolved = await resolve(ctx, orderId, input, new Map(), false)
  if (resolved.length === 0) return
  const items = await serialLines(ctx, orderId)
  const parcels = await ctx.tx
    .select({
      id: fulfillmentOrder.id,
      locationId: fulfillmentOrder.locationId,
      lineId: fulfillmentOrderLine.orderLineId,
      packed: fulfillmentOrderLine.fulfilledQuantity,
    })
    .from(fulfillmentOrderLine)
    .innerJoin(fulfillmentOrder, eq(fulfillmentOrder.id, fulfillmentOrderLine.fulfillmentOrderId))
    .where(and(eq(fulfillmentOrder.orderId, orderId), ne(fulfillmentOrder.status, 'cancelled')))
    .orderBy(asc(fulfillmentOrder.position))
  parcels.sort((a, b) => Number(b.id === fulfillmentOrderId) - Number(a.id === fulfillmentOrderId))
  const taken = new Map<string, number>()
  for (const i of items) {
    for (const u of i.recorded) {
      const slot = `${u.fulfillmentOrderId}:${i.lineId}:${i.variantId}`
      taken.set(slot, (taken.get(slot) ?? 0) + 1)
    }
  }
  const now = new Date()
  for (const { unit, lineId } of resolved) {
    const perUnit =
      items.find((i) => i.lineId === lineId && i.variantId === unit.variantId)?.perUnit ?? 1
    const slotOf = (parcelId: string) => `${parcelId}:${lineId}:${unit.variantId}`
    const parcel = parcels.find(
      (p) => p.lineId === lineId && (taken.get(slotOf(p.id)) ?? 0) < p.packed * perUnit,
    )
    if (parcel) taken.set(slotOf(parcel.id), (taken.get(slotOf(parcel.id)) ?? 0) + 1)
    const [sold] = await ctx.tx
      .update(serialUnit)
      .set({
        status: 'sold',
        orderId,
        orderLineId: lineId,
        fulfillmentOrderId: parcel?.id ?? null,
        locationId: parcel?.locationId ?? unit.locationId,
        soldAt: now,
        returnRequestId: null,
        replacedById: null,
        updatedAt: now,
      })
      // Locked above, so this always matches; the status is here so no path can sell it twice.
      .where(and(eq(serialUnit.id, unit.id), eq(serialUnit.status, 'in_stock')))
      .returning({ id: serialUnit.id })
    if (!sold) {
      throw new SerialError('SERIAL_ALREADY_SOLD', `Serial ${unit.serial} was already sold.`, {
        storeId: ctx.storeId,
        serial: unit.serial,
      })
    }
  }
  await addEvents(
    ctx,
    resolved.map(({ unit }) => ({
      serialUnitId: unit.id,
      kind: 'packed' as const,
      orderId,
      author: input.by,
    })),
  )
  await linkReplacementUnits(ctx, orderId)
}

/**
 * An order line's units came out of a parcel before it left: its recorded units are in stock
 * again at that parcel's location. Called for every unpack, also once tracking was turned off.
 */
export async function freeUnpackedSerials(
  ctx: StoreContext,
  orderId: string,
  rows: readonly { fulfillmentOrderId: string; orderLineId: string; locationId: string }[],
): Promise<void> {
  for (const row of rows) {
    const freed = await ctx.tx
      .update(serialUnit)
      .set({
        status: 'in_stock',
        locationId: row.locationId,
        orderId: null,
        orderLineId: null,
        fulfillmentOrderId: null,
        soldAt: null,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(serialUnit.storeId, ctx.storeId),
          eq(serialUnit.status, 'sold'),
          eq(serialUnit.orderLineId, row.orderLineId),
          // No parcel on record: the only parcel its line was packed from is this one.
          sql`coalesce(${serialUnit.fulfillmentOrderId}, ${row.fulfillmentOrderId}) = ${row.fulfillmentOrderId}`,
        ),
      )
      .returning({ id: serialUnit.id })
    if (freed.length === 0) continue
    const ids = freed.map((u) => u.id)
    // A faulty unit it went out for waits for its new unit again.
    await ctx.tx
      .update(serialUnit)
      .set({ replacedById: null, updatedAt: new Date() })
      .where(inArray(serialUnit.replacedById, ids))
    await addEvents(
      ctx,
      ids.map((id) => ({ serialUnitId: id, kind: 'unpacked' as const, orderId })),
    )
  }
}

/**
 * An order booked parcel by parcel: the part of its scanned serials that belongs to one parcel,
 * so each booking records its own. Serials already recorded are left out.
 */
export async function serialsForParcel(
  ctx: StoreContext,
  orderId: string,
  input: PackSerials | undefined,
  fulfillmentOrderId: string,
): Promise<PackSerials | undefined> {
  if (!input) return undefined
  const left = await leftToPack(ctx, orderId, fulfillmentOrderId)
  const items = await serialLines(ctx, orderId)
  const lines = input.lines.flatMap((l) => {
    const takes = items.filter((i) => i.lineId === l.lineId)
    const room = takes.reduce((n, i) => n + (left.get(l.lineId) ?? 0) * i.perUnit, 0)
    if (room === 0) return []
    const done = new Set(takes.flatMap((i) => i.recorded.map((u) => u.serialKey)))
    const serials = [...uniqueSerials(l.serials)].filter(([key]) => !done.has(key))
    return [{ lineId: l.lineId, serials: serials.slice(0, room).map(([, serial]) => serial) }]
  })
  return { ...input, lines }
}
