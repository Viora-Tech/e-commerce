/** SOURCE OF TRUTH: addSerials, importSerials, serialsForReceipt
 * WHAT:  Puts units on record as `in_stock`: typed or pasted by staff, from a file by SKU, or
 *        scanned while receiving a purchase order.
 * WHY:   A serial already in stock, with a customer or scanned twice is refused alone: the rest of
 *        the list is still added, so one bad scan never loses a box of good ones. Sending the same
 *        list again adds nothing twice (unique index plus `on conflict do nothing`).
 * WHERE: api routers/serials.ts, inventory/receiving.ts. Stock counts are not changed here.
 */
import { serialUnit, variant } from '@commerce/db'
import { and, eq, inArray, isNull, sql } from 'drizzle-orm'
import type { StoreContext } from '../context'
import { assertLocations, defaultLocationId } from '../inventory/levels'
import { bundleOf, bundlesOf } from '../inventory/shared-stock'
import { cleanSerial, SERIAL_LENGTH_MAX, serialKey } from './rules'
import {
  addEvents,
  findByKeys,
  notInStockMessage,
  SerialError,
  type SerialUnitRow,
  uniqueSerials,
  variantNames,
} from './units'

/** One serial that was not added, and why, ready to show. */
export type RefusedSerial = {
  serial: string
  reason:
    | 'twice'
    | 'in_stock'
    | 'sold'
    | 'replaced'
    | 'too_long'
    | 'too_many'
    | 'unknown_sku'
    | 'serials_off'
  message: string
}

export type AddedSerials = {
  added: { id: string; serial: string }[]
  refused: RefusedSerial[]
}

type AddInput = {
  variantId: string
  serials: readonly string[]
  locationId: string
  author: string | null
  /** Set when they came in with a purchase order. */
  receipt?: { purchaseOrderId: string; lineId: string; receiptId: string } | undefined
  /** No more than this many are added (the units accepted on the receipt line). */
  max?: number | undefined
}

/**
 * Adds each good serial of the list. A unit that came back (`returned`) or was removed
 * (`written_off`) is put back in stock; one in stock, sold or replaced is refused.
 */
export async function addUnits(ctx: StoreContext, input: AddInput): Promise<AddedSerials> {
  const out: AddedSerials = { added: [], refused: [] }
  const refuse = (serial: string, reason: RefusedSerial['reason'], message: string) =>
    out.refused.push({ serial, reason, message })

  const wanted = new Map<string, string>()
  for (const raw of input.serials) {
    const serial = cleanSerial(raw)
    const key = serialKey(raw)
    if (!key) continue
    if (serial.length > SERIAL_LENGTH_MAX) {
      refuse(serial.slice(0, 40), 'too_long', `A serial can be ${SERIAL_LENGTH_MAX} characters.`)
    } else if (wanted.has(key)) {
      refuse(serial, 'twice', `Serial ${serial} is in the list twice.`)
    } else wanted.set(key, serial)
  }
  const before = new Map(
    (await findByKeys(ctx, [...wanted.keys()], { lock: true }))
      .filter((u) => u.variantId === input.variantId)
      .map((u) => [u.serialKey, u]),
  )
  const isBack = (u: SerialUnitRow) => u.status === 'returned' || u.status === 'written_off'
  const insert: { serial: string; key: string }[] = []
  const revive: SerialUnitRow[] = []
  for (const [key, serial] of wanted) {
    const unit = before.get(key)
    if (unit && !isBack(unit)) {
      const reason = unit.status === 'sold' || unit.status === 'replaced' ? unit.status : 'in_stock'
      refuse(serial, reason, await notInStockMessage(ctx, unit))
    } else if (input.max !== undefined && insert.length + revive.length >= input.max) {
      refuse(serial, 'too_many', `Serial ${serial} was left out: more serials than units.`)
    } else if (unit) revive.push(unit)
    else insert.push({ serial, key })
  }

  const place = {
    status: 'in_stock' as const,
    locationId: input.locationId,
    purchaseOrderLineId: input.receipt?.lineId ?? null,
    purchaseOrderReceiptId: input.receipt?.receiptId ?? null,
  }
  if (insert.length > 0) {
    const rows = await ctx.tx
      .insert(serialUnit)
      .values(
        insert.map((s) => ({
          storeId: ctx.storeId,
          variantId: input.variantId,
          serial: s.serial,
          serialKey: s.key,
          ...place,
        })),
      )
      .onConflictDoNothing()
      .returning({ id: serialUnit.id, serial: serialUnit.serial, key: serialUnit.serialKey })
    const made = new Set(rows.map((r) => r.key))
    out.added.push(...rows.map(({ id, serial }) => ({ id, serial })))
    // Someone else added it a moment ago.
    for (const s of insert) {
      if (!made.has(s.key)) refuse(s.serial, 'in_stock', `Serial ${s.serial} is already in stock.`)
    }
  }
  if (revive.length > 0) {
    await ctx.tx
      .update(serialUnit)
      .set({
        status: 'in_stock',
        locationId: input.locationId,
        // A unit put back by hand keeps the purchase order it first came in with.
        ...(input.receipt ? place : {}),
        updatedAt: new Date(),
      })
      .where(
        inArray(
          serialUnit.id,
          revive.map((u) => u.id),
        ),
      )
    out.added.push(...revive.map(({ id, serial }) => ({ id, serial })))
  }
  await addEvents(
    ctx,
    out.added.map((u) => ({
      serialUnitId: u.id,
      kind: input.receipt ? ('received' as const) : ('added' as const),
      purchaseOrderId: input.receipt?.purchaseOrderId ?? null,
      author: input.author,
    })),
  )
  return out
}

export type AddSerialsInput = {
  variantId: string
  serials: readonly string[]
  /** Where the units are; the shop's main location when left out. */
  locationId?: string | undefined
}

/** "Add serials": units already on the shelf, typed, scanned or pasted by staff. */
export async function addSerials(
  ctx: StoreContext,
  input: AddSerialsInput,
  author: string | null,
): Promise<AddedSerials> {
  const refuse = (code: ConstructorParameters<typeof SerialError>[0], message: string) =>
    new SerialError(code, message, { storeId: ctx.storeId })
  const found = (await variantNames(ctx, [input.variantId])).get(input.variantId)
  if (!found) throw refuse('SERIAL_NOT_FOUND', 'Product not found.')
  if (!found.tracks) {
    throw refuse('SERIALS_OFF', `Turn on serial numbers for ${found.name} first.`)
  }
  if (await bundleOf(ctx.tx, input.variantId)) {
    throw refuse(
      'SERIALS_OFF',
      `${found.name} is made from other items. Add the serials on those items.`,
    )
  }
  if (!input.serials.some((s) => serialKey(s))) {
    throw refuse('SERIAL_EMPTY', 'Scan or type at least one serial number.')
  }
  if (input.locationId) await assertLocations(ctx.tx, ctx.storeId, [input.locationId])
  const locationId = input.locationId ?? (await defaultLocationId(ctx.tx, ctx.storeId))
  return addUnits(ctx, { ...input, locationId, author })
}

/** "Import serials": a file of SKU and serial. Each row stands alone, as in `addSerials`. */
export async function importSerials(
  ctx: StoreContext,
  input: { rows: readonly { sku: string; serial: string }[]; locationId?: string | undefined },
  author: string | null,
): Promise<AddedSerials> {
  const out: AddedSerials = { added: [], refused: [] }
  const skus = [...new Set(input.rows.map((r) => r.sku.trim().toLowerCase()))].filter(Boolean)
  const found = skus.length
    ? await ctx.tx
        .select({ id: variant.id, sku: sql<string>`lower(trim(${variant.sku}))` })
        .from(variant)
        .where(
          and(
            eq(variant.storeId, ctx.storeId),
            isNull(variant.archivedAt),
            inArray(sql`lower(trim(${variant.sku}))`, skus),
          ),
        )
    : []
  const lists = new Map<string, string[]>()
  for (const r of input.rows) {
    const matches = found.filter((v) => v.sku === r.sku.trim().toLowerCase())
    const [only] = matches
    if (!only || matches.length > 1) {
      const why = only ? 'is on more than one product' : 'was not found'
      out.refused.push({
        serial: cleanSerial(r.serial),
        reason: 'unknown_sku',
        message: `SKU ${r.sku.trim() || '(empty)'} ${why}.`,
      })
    } else lists.set(only.id, [...(lists.get(only.id) ?? []), r.serial])
  }
  for (const [variantId, serials] of lists) {
    try {
      const { added, refused } = await addSerials(
        ctx,
        { variantId, serials, locationId: input.locationId },
        author,
      )
      out.added.push(...added)
      out.refused.push(...refused)
    } catch (err) {
      // Refused before anything was written: this product's rows only.
      if (!(err instanceof SerialError)) throw err
      const { message } = err
      out.refused.push(
        ...serials.map((s) => ({
          serial: cleanSerial(s),
          reason: 'serials_off' as const,
          message,
        })),
      )
    }
  }
  return out
}

export type ReceiptSerials = {
  purchaseOrderId: string
  receiptId: string
  locationId: string
  author: string | null
  lines: { lineId: string; variantId: string; accepted: number; serials: readonly string[] }[]
}

type ReceiptLine = { variantId: string; accepted: number; serials?: readonly string[] | undefined }

/** Only the lines that carry serials for a product that tracks them; a bundle keeps none. */
async function trackedLines<T extends ReceiptLine>(ctx: StoreContext, lines: readonly T[]) {
  const scanned = lines.filter((l) => l.serials?.length)
  const ids = scanned.map((l) => l.variantId)
  const names = await variantNames(ctx, ids)
  const bundles = await bundlesOf(ctx.tx, ids)
  return scanned.filter((l) => names.get(l.variantId)?.tracks && !bundles.has(l.variantId))
}

/** Receive items was sent more serials than accepted units on a line: nothing is received. */
export async function assertReceiptSerials(
  ctx: StoreContext,
  lines: readonly ReceiptLine[],
): Promise<void> {
  for (const l of await trackedLines(ctx, lines)) {
    const n = uniqueSerials(l.serials ?? []).size
    if (n <= l.accepted) continue
    const s = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`
    throw new SerialError(
      'SERIAL_TOO_MANY',
      `You scanned ${s(n, 'serial')} for ${s(l.accepted, 'accepted unit')}. Remove the extra ones or accept more units.`,
      { storeId: ctx.storeId },
    )
  }
}

/** Serials scanned while receiving; lines whose product does not track serials are left alone. */
export async function serialsForReceipt(
  ctx: StoreContext,
  input: ReceiptSerials,
): Promise<{ added: number; refused: (RefusedSerial & { lineId: string })[] }> {
  const out: { added: number; refused: (RefusedSerial & { lineId: string })[] } = {
    added: 0,
    refused: [],
  }
  for (const l of await trackedLines(ctx, input.lines)) {
    if (l.accepted < 1) continue
    const { added, refused } = await addUnits(ctx, {
      variantId: l.variantId,
      serials: l.serials,
      locationId: input.locationId,
      author: input.author,
      receipt: {
        purchaseOrderId: input.purchaseOrderId,
        lineId: l.lineId,
        receiptId: input.receiptId,
      },
      max: l.accepted,
    })
    out.added += added.length
    out.refused.push(...refused.map((r) => ({ ...r, lineId: l.lineId })))
  }
  return out
}
