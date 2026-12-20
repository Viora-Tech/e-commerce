/** SOURCE OF TRUTH: makeSerialNumbers, serialNumberPlan, numbersForReceiving, numbersToPrint
 * WHAT:  our own serial numbers, for products that have the same barcode on every box: makes N
 *        numbers ("VEIL-00001"...), and puts them on record as units in stock, or keeps them for a
 *        purchase order line until it is received.
 * WHY:   a number must never be used twice in a shop. One lock per shop makes two presses queue,
 *        the number is picked inside the same transaction, and `serial_number` keeps every number
 *        ever made, so a removed unit or a deleted product never frees one.
 * WHERE: api routers/serials.ts; receiving reads the numbers back as normal serials (add.ts).
 *        Stock counts are never changed here.
 */
import {
  newId,
  product,
  purchaseOrder,
  purchaseOrderLine,
  serialBatch,
  serialNumber,
  serialUnit,
  variant,
} from '@commerce/db'
import { and, asc, desc, eq, inArray, max, sql } from 'drizzle-orm'
import type { StoreContext } from '../context'
import { defaultLocationId } from '../inventory/levels'
import { bundleOf } from '../inventory/shared-stock'
import { remainingOf } from '../inventory/stock'
import { addUnits } from './add'
import {
  cleanPrefix,
  makeNumber,
  prefixProblem,
  SERIAL_NUMBERS_MAX,
  SERIAL_PREFIX_MAX,
  suggestPrefix,
} from './number-rules'
import { numberingSql, type SerialNumbering } from './numbering'
import { serialKey } from './rules'
import { SerialError, type SerialErrorCode } from './units'

/** How the stickers were printed: ids of `@commerce/invoices/stickers`. */
export type StickerChoice = { size: string; paper: string }

/** More full blocks of used numbers than this means the prefix is worn out. */
const MAX_LOOKS = 100

const fail = (ctx: StoreContext, code: SerialErrorCode, message: string) =>
  new SerialError(code, message, { storeId: ctx.storeId })

const units = (n: number) => `${n} ${n === 1 ? 'unit' : 'units'}`

async function productOf(ctx: StoreContext, variantId: string) {
  const [v] = await ctx.tx
    .select({
      productId: product.id,
      title: product.title,
      variantTitle: variant.title,
      sku: variant.sku,
      tracks: product.trackSerials,
    })
    .from(variant)
    .innerJoin(product, eq(product.id, variant.productId))
    .where(and(eq(variant.id, variantId), eq(variant.storeId, ctx.storeId)))
  if (!v) throw fail(ctx, 'SERIAL_NOT_FOUND', 'Product not found.')
  return v
}

/** The next `count` numbers of a prefix nobody in this shop has used, in order. */
async function freeNumbers(ctx: StoreContext, prefix: string, count: number) {
  const [last] = await ctx.tx
    .select({ n: max(serialBatch.lastNumber) })
    .from(serialBatch)
    .where(and(eq(serialBatch.storeId, ctx.storeId), eq(serialBatch.prefix, prefix)))
  const free: { n: number; serial: string }[] = []
  let next = (last?.n ?? 0) + 1
  for (let look = 0; look < MAX_LOOKS; look += 1) {
    const block = Array.from({ length: count }, (_, i) => ({
      n: next + i,
      serial: makeNumber(prefix, next + i),
    }))
    next += count
    const keys = block.map((b) => serialKey(b.serial))
    const onUnits = await ctx.tx
      .select({ key: serialUnit.serialKey })
      .from(serialUnit)
      .where(and(eq(serialUnit.storeId, ctx.storeId), inArray(serialUnit.serialKey, keys)))
    const made = await ctx.tx
      .select({ key: serialNumber.serialKey })
      .from(serialNumber)
      .where(and(eq(serialNumber.storeId, ctx.storeId), inArray(serialNumber.serialKey, keys)))
    const used = new Set([...onUnits, ...made].map((r) => r.key))
    free.push(...block.filter((b) => !used.has(serialKey(b.serial))))
    if (free.length >= count) return free.slice(0, count)
  }
  throw fail(ctx, 'SERIAL_TAKEN', `Too many numbers start with ${prefix}. Use another prefix.`)
}

/** Units in stock with no serial, at each location that has some, the most first. */
async function missingByLocation(ctx: StoreContext, variantId: string) {
  const rows = await ctx.tx.execute<{ location_id: string; missing: number }>(sql`
    select l.location_id, (l.on_hand - (select count(*) from serial_unit u
        where u.store_id = l.store_id and u.variant_id = l.variant_id
          and u.location_id = l.location_id and u.status = 'in_stock'))::int as missing
    from inventory_level l
    where l.store_id = ${ctx.storeId} and l.variant_id = ${variantId}
    order by missing desc, l.location_id`)
  return rows
    .filter((r) => r.missing > 0)
    .map((r) => ({ locationId: r.location_id, missing: r.missing }))
}

/** Units in stock without a serial, whatever their location ("29 units, never scanned"). */
async function missingUnits(ctx: StoreContext, variantId: string): Promise<number> {
  const [r] = await ctx.tx.execute<{ missing: number }>(sql`
    select greatest(0,
      greatest(0, coalesce((select sum(l.on_hand) from inventory_level l
        where l.store_id = ${ctx.storeId} and l.variant_id = ${variantId}), 0))
      - (select count(*) from serial_unit u where u.store_id = ${ctx.storeId}
          and u.variant_id = ${variantId} and u.status = 'in_stock'))::int as missing`)
  return r?.missing ?? 0
}

/** Numbers made for these purchase order lines that no unit carries yet, in order. */
async function waitingNumbers(ctx: StoreContext, lineIds: readonly string[]) {
  if (lineIds.length === 0) return []
  return ctx.tx
    .select({
      lineId: sql<string>`${serialBatch.purchaseOrderLineId}`,
      serial: serialNumber.serial,
    })
    .from(serialNumber)
    .innerJoin(serialBatch, eq(serialBatch.id, serialNumber.batchId))
    .where(
      and(
        eq(serialBatch.storeId, ctx.storeId),
        inArray(serialBatch.purchaseOrderLineId, [...lineIds]),
        sql`not exists (select 1 from serial_unit u
          where u.store_id = serial_number.store_id and u.serial_key = serial_number.serial_key)`,
      ),
    )
    .orderBy(asc(serialBatch.createdAt), asc(serialBatch.id), asc(serialNumber.position))
}

/** The line must still be open for this many units. Locks its order, as receiving does. */
async function assertLineRoom(
  ctx: StoreContext,
  input: { variantId: string; lineId: string; count: number },
): Promise<void> {
  const [found] = await ctx.tx
    .select({ line: purchaseOrderLine, status: purchaseOrder.status })
    .from(purchaseOrderLine)
    .innerJoin(purchaseOrder, eq(purchaseOrder.id, purchaseOrderLine.purchaseOrderId))
    .where(and(eq(purchaseOrderLine.id, input.lineId), eq(purchaseOrder.storeId, ctx.storeId)))
    .for('update')
  if (!found || found.line.variantId !== input.variantId) {
    throw fail(ctx, 'SERIAL_LINE_NOT_FOUND', 'This item is not on the purchase order.')
  }
  const open = found.status === 'ordered' || found.status === 'partially_received'
  const waiting = (await waitingNumbers(ctx, [input.lineId])).length
  const room = open ? Math.max(0, remainingOf(found.line) - waiting) : 0
  if (input.count > room) {
    throw fail(
      ctx,
      'SERIAL_TOO_MANY',
      room === 0
        ? 'Every unit still to come already has a number.'
        : `Only ${units(room)} still to come ${room === 1 ? 'has' : 'have'} no number.`,
    )
  }
}

/** Puts new numbers on record as units in stock, at the locations that miss serials. */
async function stockNumbers(
  ctx: StoreContext,
  variantId: string,
  serials: readonly string[],
  author: string | null,
): Promise<void> {
  const left = [...serials]
  const places = await missingByLocation(ctx, variantId)
  const home = await defaultLocationId(ctx.tx, ctx.storeId)
  const shares = places.map((p) => ({ locationId: p.locationId, take: left.splice(0, p.missing) }))
  if (left.length > 0) shares.push({ locationId: home, take: left })
  for (const { locationId, take } of shares) {
    if (take.length === 0) continue
    const { refused } = await addUnits(ctx, { variantId, serials: take, locationId, author })
    // Someone typed one of these numbers this very moment: nothing is made, the next try is fine.
    if (refused.length > 0) {
      throw fail(ctx, 'SERIAL_TAKEN', 'Someone just used one of these numbers. Try again.')
    }
  }
}

export type MakeNumbersInput = {
  /** Made by the screen once per press: the same one again gives the same numbers. */
  requestId: string
  variantId: string
  prefix: string
  count: number
  /** Set while receiving: the numbers wait on this line and become units when it is received. */
  purchaseOrderLineId?: string | undefined
  print: StickerChoice
}

/** "Make and print N". Returns the numbers in the order they are printed. */
export async function makeSerialNumbers(
  ctx: StoreContext,
  input: MakeNumbersInput,
  author: string | null,
): Promise<{ serials: string[] }> {
  const prefix = cleanPrefix(input.prefix)
  const problem = prefixProblem(input.prefix)
  if (problem) {
    const why = {
      empty: 'Type a prefix.',
      letters: 'Use only letters, digits and dashes in the prefix.',
      long: `A prefix can be ${SERIAL_PREFIX_MAX} characters.`,
    }[problem]
    throw fail(ctx, 'SERIAL_EMPTY', why)
  }
  if (!Number.isInteger(input.count) || input.count < 1 || input.count > SERIAL_NUMBERS_MAX) {
    throw fail(ctx, 'SERIAL_TOO_MANY', `Make 1 to ${SERIAL_NUMBERS_MAX} numbers at a time.`)
  }

  // Everyone making numbers in this shop queues here, whatever the prefix.
  await ctx.tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`serial_numbers:${ctx.storeId}`}, 0))`,
  )
  const [before] = await ctx.tx
    .select({ id: serialBatch.id, variantId: serialBatch.variantId })
    .from(serialBatch)
    .where(and(eq(serialBatch.storeId, ctx.storeId), eq(serialBatch.requestId, input.requestId)))
  if (before) {
    if (before.variantId !== input.variantId) {
      throw fail(ctx, 'SERIAL_NOT_FOUND', 'These numbers were made for another product.')
    }
    const rows = await ctx.tx
      .select({ serial: serialNumber.serial })
      .from(serialNumber)
      .where(eq(serialNumber.batchId, before.id))
      .orderBy(asc(serialNumber.position))
    return { serials: rows.map((r) => r.serial) }
  }

  const found = await productOf(ctx, input.variantId)
  if (!found.tracks) {
    throw fail(ctx, 'SERIALS_OFF', `Turn on serial numbers for ${found.title} first.`)
  }
  if (await bundleOf(ctx.tx, input.variantId)) {
    throw fail(
      ctx,
      'SERIALS_OFF',
      `${found.title} is made from other items. Make the numbers on those items.`,
    )
  }
  const lineId = input.purchaseOrderLineId
  if (lineId) {
    await assertLineRoom(ctx, { variantId: input.variantId, lineId, count: input.count })
  } else {
    const missing = await missingUnits(ctx, input.variantId)
    if (input.count > missing) {
      throw fail(
        ctx,
        'SERIAL_TOO_MANY',
        missing === 0
          ? 'Every unit in stock already has a number.'
          : `Only ${units(missing)} in stock ${missing === 1 ? 'has' : 'have'} no number.`,
      )
    }
  }

  const made = await freeNumbers(ctx, prefix, input.count)
  const batchId = newId()
  await ctx.tx.insert(serialBatch).values({
    id: batchId,
    storeId: ctx.storeId,
    requestId: input.requestId,
    variantId: input.variantId,
    purchaseOrderLineId: lineId ?? null,
    prefix,
    lastNumber: made.at(-1)?.n ?? 0,
    stickerSize: input.print.size,
    paper: input.print.paper,
    author,
  })
  await ctx.tx.insert(serialNumber).values(
    made.map((m, position) => ({
      storeId: ctx.storeId,
      batchId,
      position,
      serial: m.serial,
      serialKey: serialKey(m.serial),
    })),
  )
  const serials = made.map((m) => m.serial)
  if (!lineId) await stockNumbers(ctx, input.variantId, serials, author)
  return { serials }
}

export type SerialNumberPlan = {
  prefix: string
  first: string
  last: string
  /** How this shop printed last time; null before the first time. */
  lastPrint: StickerChoice | null
}

/**
 * What the dialog shows before anything is made: the prefix (what this product used before, else
 * from its SKU) and the numbers that would come next. Nothing is kept for the reader.
 */
export async function serialNumberPlan(
  ctx: StoreContext,
  input: { variantId: string; prefix?: string | undefined; count: number },
): Promise<SerialNumberPlan> {
  const found = await productOf(ctx, input.variantId)
  let prefix = input.prefix && !prefixProblem(input.prefix) ? cleanPrefix(input.prefix) : null
  if (!prefix) {
    const [used] = await ctx.tx
      .select({ prefix: serialBatch.prefix })
      .from(serialBatch)
      .innerJoin(variant, eq(variant.id, serialBatch.variantId))
      .where(and(eq(serialBatch.storeId, ctx.storeId), eq(variant.productId, found.productId)))
      .orderBy(sql`${variant.id} = ${input.variantId} desc`, desc(serialBatch.createdAt))
      .limit(1)
    prefix = used?.prefix ?? suggestPrefix(found)
  }
  const numbers = await freeNumbers(ctx, prefix, input.count)
  const [printed] = await ctx.tx
    .select({ size: serialBatch.stickerSize, paper: serialBatch.paper })
    .from(serialBatch)
    .where(eq(serialBatch.storeId, ctx.storeId))
    .orderBy(desc(serialBatch.printedAt), desc(serialBatch.id))
    .limit(1)
  return {
    prefix,
    first: numbers[0]?.serial ?? '',
    last: numbers.at(-1)?.serial ?? '',
    lastPrint: printed ?? null,
  }
}

export type ReceivingNumbers = {
  lineId: string
  /** Made for this line and not received yet. */
  made: string[]
  numbering: SerialNumbering
}

/** For Receive items: the numbers waiting on each line, and how its product is usually numbered. */
export async function numbersForReceiving(
  ctx: StoreContext,
  purchaseOrderId: string,
): Promise<ReceivingNumbers[]> {
  const lines = await ctx.tx
    .select({
      lineId: purchaseOrderLine.id,
      numbering: numberingSql(sql.raw('purchase_order_line.variant_id')),
    })
    .from(purchaseOrderLine)
    .where(
      and(
        eq(purchaseOrderLine.storeId, ctx.storeId),
        eq(purchaseOrderLine.purchaseOrderId, purchaseOrderId),
      ),
    )
  const waiting = await waitingNumbers(
    ctx,
    lines.map((l) => l.lineId),
  )
  return lines.map((l) => ({
    ...l,
    made: waiting.filter((w) => w.lineId === l.lineId).map((w) => w.serial),
  }))
}

/**
 * The stickers to print: these numbers in this order, only ones we made for this product, with
 * what is written above the barcode. Remembers how the shop prints.
 */
export async function numbersToPrint(
  ctx: StoreContext,
  input: { variantId: string; serials: readonly string[]; print: StickerChoice },
): Promise<{ title: string; variantTitle: string; serials: string[] }> {
  const { title, variantTitle } = await productOf(ctx, input.variantId)
  const keys = [...new Set(input.serials.map(serialKey))]
  const rows = await ctx.tx
    .select({
      key: serialNumber.serialKey,
      serial: serialNumber.serial,
      batchId: serialNumber.batchId,
    })
    .from(serialNumber)
    .innerJoin(serialBatch, eq(serialBatch.id, serialNumber.batchId))
    .where(
      and(
        eq(serialNumber.storeId, ctx.storeId),
        eq(serialBatch.variantId, input.variantId),
        inArray(serialNumber.serialKey, keys),
      ),
    )
  const byKey = new Map(rows.map((r) => [r.key, r.serial]))
  const serials = keys.flatMap((k) => byKey.get(k) ?? [])
  if (serials.length === 0 || serials.length < keys.length) {
    throw fail(ctx, 'SERIAL_NOT_FOUND', 'Some of these numbers were not made here.')
  }
  await ctx.tx
    .update(serialBatch)
    .set({ stickerSize: input.print.size, paper: input.print.paper, printedAt: new Date() })
    .where(inArray(serialBatch.id, [...new Set(rows.map((r) => r.batchId))]))
  return { title, variantTitle, serials }
}
