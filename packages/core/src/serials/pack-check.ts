/** SOURCE OF TRUTH: packingSerials, checkPackScan
 * WHAT:  Scanning while packing: which items of the order take a serial and how many are still to
 *        scan, and what one scan is (right unit, wrong product, already sold, not on record).
 * WHY:   The screen answers each scan at once and saves nothing; the pack itself checks again under
 *        a lock (pack.ts). Serials already scanned on the screen are sent along, so two phones'
 *        worth of scans are never mixed up with what is saved.
 * WHERE: api routers/serials.ts.
 */
import { address, customer, fulfillmentOrder, fulfillmentOrderLine, order } from '@commerce/db'
import { and, eq } from 'drizzle-orm'
import type { StoreContext } from '../context'
import { orderLinesWithImages } from '../returns/order-facts'
import { type LineItem, serialLines } from './pack'
import { cleanSerial, serialKey } from './rules'
import { findByKeys, notInStockMessage, SerialError, uniqueSerials } from './units'
import { customerNameSql, rowsByIds, type SerialRow, type SerialViewer } from './view'

/** An item that takes serials; a bundle line gives one entry per item it is made from. */
export type PackingItem = {
  lineId: string
  variantId: string
  /** "Hyperlight N / Black". */
  name: string
  /** The line's title when the item is part of a bundle; null otherwise. */
  partOf: string | null
  sku: string | null
  imageUrl: string | null
  /** Units not packed yet (of this parcel, when one was named): how many serials to scan. */
  toScan: number
  /** Of those, scanned on the screen so far. */
  scanned: number
  /** Serials saved on units already packed. */
  packed: string[]
  /** Units packed without a serial; they can still be scanned when the order is booked. */
  packedWithout: number
}

export type PackingSerials = {
  order: { id: string; number: number; customerName: string | null; city: string | null }
  /** Empty when nothing on the order tracks serials: pack as usual. */
  items: PackingItem[]
}

export type ScannedLine = { lineId: string; serials: readonly string[] }

type Input = {
  orderId: string
  fulfillmentOrderId?: string | undefined
  scanned?: readonly ScannedLine[] | undefined
}

/** The order's items that take serials, with what is still to scan. Null: no such order. */
export async function packingSerials(
  ctx: StoreContext,
  input: Input,
  viewer: SerialViewer,
): Promise<PackingSerials | null> {
  const [o] = await ctx.tx
    .select({
      id: order.id,
      number: order.number,
      customerName: customerNameSql,
      city: address.city,
    })
    .from(order)
    .leftJoin(customer, eq(customer.id, order.customerId))
    .leftJoin(address, eq(address.id, order.shippingAddressId))
    .where(and(eq(order.id, input.orderId), eq(order.storeId, ctx.storeId)))
  if (!o) return null
  const items = await serialLines(ctx, o.id)
  const who = {
    id: o.id,
    number: o.number,
    customerName: viewer.customers ? o.customerName : null,
    city: viewer.customers ? o.city : null,
  }
  if (items.length === 0) return { order: who, items: [] }
  const views = await orderLinesWithImages(ctx, o.id)
  const left = await leftPerLine(ctx, items, input.fulfillmentOrderId)
  const onScreen = await scannedUnits(ctx, items, input.scanned ?? [])
  return {
    order: who,
    items: items.map((i) => {
      const line = views.find((v) => v.id === i.lineId)
      const own = line?.variantId === i.variantId
      return {
        lineId: i.lineId,
        variantId: i.variantId,
        name: i.name,
        partOf: own ? null : (line?.title ?? null),
        sku: i.sku,
        imageUrl: line?.imageUrl ?? null,
        toScan: (left.get(i.lineId) ?? 0) * i.perUnit,
        scanned: onScreen.get(`${i.lineId}:${i.variantId}`) ?? 0,
        packed: i.recorded.map((u) => u.serial),
        packedWithout: Math.max(0, i.packedQuantity * i.perUnit - i.recorded.length),
      }
    }),
  }
}

async function leftPerLine(
  ctx: StoreContext,
  items: readonly LineItem[],
  fulfillmentOrderId: string | undefined,
): Promise<Map<string, number>> {
  if (!fulfillmentOrderId) {
    return new Map(items.map((i) => [i.lineId, Math.max(0, i.quantity - i.packedQuantity)]))
  }
  const rows = await ctx.tx
    .select({
      id: fulfillmentOrderLine.orderLineId,
      quantity: fulfillmentOrderLine.quantity,
      packed: fulfillmentOrderLine.fulfilledQuantity,
    })
    .from(fulfillmentOrderLine)
    .innerJoin(fulfillmentOrder, eq(fulfillmentOrder.id, fulfillmentOrderLine.fulfillmentOrderId))
    .where(eq(fulfillmentOrder.id, fulfillmentOrderId))
  return new Map(rows.map((r) => [r.id, Math.max(0, r.quantity - r.packed)]))
}

/** How many serials the screen holds for each item: a bundle's are told apart by their units. */
async function scannedUnits(
  ctx: StoreContext,
  items: readonly LineItem[],
  scanned: readonly ScannedLine[],
): Promise<Map<string, number>> {
  const out = new Map<string, number>()
  const units = await findByKeys(
    ctx,
    scanned.flatMap((l) => [...uniqueSerials(l.serials).keys()]),
  )
  for (const l of scanned) {
    for (const key of uniqueSerials(l.serials).keys()) {
      const item = items.find(
        (i) =>
          i.lineId === l.lineId &&
          units.some((u) => u.serialKey === key && u.variantId === i.variantId),
      )
      if (!item) continue
      const slot = `${item.lineId}:${item.variantId}`
      out.set(slot, (out.get(slot) ?? 0) + 1)
    }
  }
  return out
}

export type PackScan = PackingSerials & {
  /**
   * `ok`: add it to `lineId`. `scanned`: already on the screen. `enough`: right product, but every
   * unit of it has a serial. `wrong_product`, `already_sold`, `not_in_stock`, `unknown` (add it
   * with `serials.add`, then scan again): do not pack it.
   */
  result:
    | 'ok'
    | 'scanned'
    | 'enough'
    | 'wrong_product'
    | 'already_sold'
    | 'not_in_stock'
    | 'unknown'
  /** What to tell the packer, ready to show; null when `ok`. */
  message: string | null
  serial: string
  /** The unit scanned; null when unknown. */
  unit: SerialRow | null
  lineId: string | null
  /** What the order still needs, by name: "Hyperlight N / Black". */
  needs: string[]
}

/** What one scan is, for this order. Saves nothing. Null: no such order. */
export async function checkPackScan(
  ctx: StoreContext,
  input: Input & { serial: string },
  viewer: SerialViewer,
): Promise<PackScan | null> {
  const key = serialKey(input.serial)
  const serial = cleanSerial(input.serial)
  if (!key) {
    throw new SerialError('SERIAL_EMPTY', 'Scan or type a serial number.', { storeId: ctx.storeId })
  }
  const packing = await packingSerials(ctx, input, viewer)
  if (!packing) return null
  const units = await findByKeys(ctx, [key])
  const open = packing.items.filter((i) => i.toScan > i.scanned)
  const needs = [...new Set(open.map((i) => i.name))]
  const onOrder = units.filter((u) => packing.items.some((i) => i.variantId === u.variantId))
  const unit = onOrder.find((u) => u.status === 'in_stock') ?? onOrder[0] ?? units[0]
  const answer = async (result: PackScan['result'], message: string | null, lineId?: string) => ({
    ...packing,
    result,
    message,
    serial,
    unit: unit ? ((await rowsByIds(ctx, [unit.id], viewer))[0] ?? null) : null,
    lineId: lineId ?? null,
    needs,
  })
  if (!unit) {
    return answer('unknown', `Serial ${serial} is not in your serial numbers. Add it first.`)
  }
  const { number } = packing.order
  if (onOrder.length === 0) {
    const [row] = await rowsByIds(ctx, [unit.id], viewer)
    const is = row
      ? [row.product.title, row.product.variantTitle].filter(Boolean).join(' / ')
      : 'another product'
    return answer(
      'wrong_product',
      needs.length > 0
        ? `You scanned ${is}. #${number} needs ${needs.join(' or ')}.`
        : `You scanned ${is}. #${number} does not need it.`,
    )
  }
  if (input.scanned?.some((l) => uniqueSerials(l.serials).has(key))) {
    return answer('scanned', `Serial ${serial} is already scanned.`)
  }
  if (unit.status === 'sold') return answer('already_sold', await notInStockMessage(ctx, unit))
  if (unit.status !== 'in_stock') return answer('not_in_stock', await notInStockMessage(ctx, unit))
  const line = open.find((i) => i.variantId === unit.variantId)
  if (!line) {
    const { name } = packing.items.find((i) => i.variantId === unit.variantId) ?? { name: '' }
    return answer('enough', `#${number} already has every ${name} it needs.`)
  }
  return answer('ok', null, line.lineId)
}
