/** SOURCE OF TRUTH: SerialError, findByKeys, trackedVariants, addEvents
 * WHAT:  What every serial number rule shares: the refusal, reading and locking units by what was
 *        scanned, which variants track serials and what they are called, and writing a unit's life.
 * WHY:   Two people scanning at once must queue on the same rows in the same order, so there is one
 *        place that locks them. Stock counts are never touched from here (inventory_level is the truth).
 * WHERE: the other files of serials/; docs/design/serial-numbers.md.
 */
import { order, product, serialEvent, serialUnit, variant } from '@commerce/db'
import { and, eq, inArray } from 'drizzle-orm'
import type { StoreContext } from '../context'
import { CommerceError } from '../errors'
import { itemLabel } from '../inventory/shared-stock'
import { serialKey } from './rules'

export type SerialUnitRow = typeof serialUnit.$inferSelect

export type SerialErrorCode =
  | 'SERIAL_EMPTY'
  | 'SERIAL_UNKNOWN'
  | 'SERIAL_WRONG_PRODUCT'
  | 'SERIAL_ALREADY_SOLD'
  | 'SERIAL_NOT_IN_STOCK'
  | 'SERIAL_TWICE'
  | 'SERIAL_TOO_MANY'
  | 'SERIAL_TAKEN'
  | 'SERIAL_LINE_NOT_FOUND'
  | 'SERIAL_NOT_ON_RETURN'
  | 'SERIALS_OFF'
  | 'SERIAL_NOT_FOUND'

/** A scan was refused; the message says what was scanned and why, ready to show. */
export class SerialError extends CommerceError {
  declare readonly code: SerialErrorCode
  /** The serial it is about, when it is about one. */
  readonly serial: string | undefined

  constructor(
    code: SerialErrorCode,
    message: string,
    opts: { storeId: string; serial?: string | undefined },
  ) {
    super(code, message, { storeId: opts.storeId })
    this.serial = opts.serial
  }
}

/** Units with any of these keys (two brands can share a serial), locked in id order. */
export async function findByKeys(
  ctx: StoreContext,
  keys: readonly string[],
  opts: { lock?: boolean } = {},
): Promise<SerialUnitRow[]> {
  const wanted = [...new Set(keys)].filter((k) => k !== '')
  if (wanted.length === 0) return []
  const query = ctx.tx
    .select()
    .from(serialUnit)
    .where(and(eq(serialUnit.storeId, ctx.storeId), inArray(serialUnit.serialKey, wanted)))
    .orderBy(serialUnit.id)
  return opts.lock ? query.for('update') : query
}

/** One unit of this store, locked when it is about to change. */
export async function unitById(ctx: StoreContext, id: string): Promise<SerialUnitRow> {
  const [row] = await ctx.tx
    .select()
    .from(serialUnit)
    .where(and(eq(serialUnit.id, id), eq(serialUnit.storeId, ctx.storeId)))
    .for('update')
  if (!row) {
    throw new SerialError('SERIAL_NOT_FOUND', 'Serial number not found.', { storeId: ctx.storeId })
  }
  return row
}

type VariantName = { name: string; sku: string | null; tracks: boolean }

/** What each variant is called ("Hyperlight N / Black") and whether its product tracks serials. */
export async function variantNames(
  ctx: StoreContext,
  ids: readonly string[],
): Promise<Map<string, VariantName>> {
  const wanted = [...new Set(ids)]
  if (wanted.length === 0) return new Map()
  const rows = await ctx.tx
    .select({
      id: variant.id,
      title: variant.title,
      sku: variant.sku,
      productTitle: product.title,
      tracks: product.trackSerials,
    })
    .from(variant)
    .innerJoin(product, eq(product.id, variant.productId))
    .where(and(inArray(variant.id, wanted), eq(variant.storeId, ctx.storeId)))
  return new Map(
    rows.map((r) => [
      r.id,
      { name: itemLabel(r.productTitle, r.title), sku: r.sku, tracks: r.tracks },
    ]),
  )
}

export async function orderNumber(ctx: StoreContext, orderId: string): Promise<number | null> {
  const [o] = await ctx.tx.select({ number: order.number }).from(order).where(eq(order.id, orderId))
  return o?.number ?? null
}

/** Why a unit that is not in stock cannot be sold or added, as staff read it. */
export async function notInStockMessage(ctx: StoreContext, unit: SerialUnitRow): Promise<string> {
  const number = unit.orderId ? await orderNumber(ctx, unit.orderId) : null
  if (unit.status === 'sold') {
    return number === null
      ? `Serial ${unit.serial} was already sold.`
      : `Serial ${unit.serial} was already sold with order #${number}.`
  }
  const why = {
    in_stock: 'is already in stock',
    returned: 'came back from a customer and is not in stock',
    replaced: 'was replaced for a customer and is not in stock',
    written_off: 'was removed from your serial numbers',
  }[unit.status]
  return `Serial ${unit.serial} ${why}.`
}

export type SerialEventInput = Omit<typeof serialEvent.$inferInsert, 'id' | 'storeId' | 'createdAt'>

/** "Life of this unit": rows are only ever added. */
export async function addEvents(ctx: StoreContext, events: SerialEventInput[]): Promise<void> {
  if (events.length === 0) return
  // The clock, not the transaction's start: two things done to a unit in one request keep order.
  const at = new Date()
  await ctx.tx
    .insert(serialEvent)
    .values(events.map((e) => ({ ...e, storeId: ctx.storeId, createdAt: at })))
}

/** Unique scans in the order they came, blanks dropped: [as scanned, key]. */
export function uniqueSerials(serials: readonly string[]): Map<string, string> {
  const out = new Map<string, string>()
  for (const s of serials) {
    const key = serialKey(s)
    if (key && !out.has(key)) out.set(key, s)
  }
  return out
}
