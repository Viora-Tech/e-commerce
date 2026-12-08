import {
  inventoryAdjustment,
  inventoryLevel,
  newId,
  primarySellingLevel,
  variant,
} from '@commerce/db'
import { and, eq, sql } from 'drizzle-orm'
import type { StoreContext } from '../context'
import { routeStockMove, stockLinkOf } from '../inventory/shared-stock'

/*
 * Stock an open order holds. Placing an order (or converting a draft) adds each
 * tracked line's quantity to `reserved` (shown as Committed) at the location it
 * was reserved at, which becomes the order's parcel (fulfillment-orders.ts).
 * Moves name that location; without one they fall back to the variant's
 * primary selling row (`primarySellingLevel`), as before parcels.
 *
 * - Packing n units: on_hand and reserved both drop by n (the goods left).
 * - Cancelling: reserved drops by the unpacked remainder; on_hand is untouched (unless the
 *   cancel says not to restock: then on_hand drops too, and availability stays as it was).
 *
 * Callers make these idempotent by moving the order line's fulfilled_quantity
 * (or the order's status) under a row lock first and passing only the change,
 * so a repeated request finds nothing left to move and calls in with zero.
 *
 * Shared stock: every move goes through `landing`, so a pack variant that takes stock from
 * another moves its source by quantity × pieces per unit, logged against the source with a note
 * naming the pack (`inventory/shared-stock.ts`).
 */

export type StockMove = {
  variantId: string
  quantity: number
  /** The parcel's location; omitted, the variant's primary selling row. */
  locationId?: string | undefined
}

const levelOf = (move: StockMove) =>
  and(
    eq(inventoryLevel.variantId, move.variantId),
    move.locationId
      ? eq(inventoryLevel.locationId, move.locationId)
      : primarySellingLevel(move.variantId),
  )

/** Where the move really lands (the source for a shared-stock variant) and its history note. */
async function landing(ctx: StoreContext, move: StockMove, note: string | null = null) {
  return routeStockMove(move, await stockLinkOf(ctx.tx, move.variantId), note)
}

async function isTracked(ctx: StoreContext, variantId: string): Promise<boolean> {
  const [v] = await ctx.tx
    .select({ trackInventory: variant.trackInventory })
    .from(variant)
    .where(eq(variant.id, variantId))
  return v?.trackInventory ?? false
}

/** Units that left the building: on hand and committed drop together, logged as sold. */
export async function shipCommittedStock(ctx: StoreContext, move: StockMove): Promise<void> {
  await takeCommittedStock(ctx, move, 'sold', null)
}

/**
 * A cancelled order's units that do not go back on sale ("Restock" off): on hand and
 * committed drop together, so what is available stays as it was, logged as `other`.
 */
export async function writeOffCommittedStock(
  ctx: StoreContext,
  move: StockMove,
  note = 'Order cancelled without restocking',
): Promise<void> {
  await takeCommittedStock(ctx, move, 'other', note)
}

async function takeCommittedStock(
  ctx: StoreContext,
  move: StockMove,
  reason: 'sold' | 'other',
  note: string | null,
): Promise<void> {
  if (move.quantity <= 0) return
  // Untracked variants were never reserved and keep no count.
  if (!(await isTracked(ctx, move.variantId))) return
  const land = await landing(ctx, move, note)
  const [level] = await ctx.tx
    .update(inventoryLevel)
    .set({
      onHand: sql`greatest(0, ${inventoryLevel.onHand} - ${land.quantity})`,
      reserved: sql`greatest(0, ${inventoryLevel.reserved} - ${land.quantity})`,
    })
    .where(levelOf(land))
    .returning({ locationId: inventoryLevel.locationId })
  if (!level) return
  await ctx.tx.insert(inventoryAdjustment).values({
    id: newId(),
    storeId: ctx.storeId,
    variantId: land.variantId,
    locationId: level.locationId,
    delta: -land.quantity,
    reason,
    note: land.note,
  })
}

/**
 * Packed units back on the shelf (a cancelled label, owner 10 Nov 2026): the reverse of
 * `shipCommittedStock`, on hand and committed rise together, logged as `other`.
 */
export async function unshipCommittedStock(ctx: StoreContext, move: StockMove): Promise<void> {
  if (move.quantity <= 0) return
  if (!(await isTracked(ctx, move.variantId))) return
  const land = await landing(ctx, move, 'Label cancelled: unpacked')
  const [level] = await ctx.tx
    .update(inventoryLevel)
    .set({
      onHand: sql`${inventoryLevel.onHand} + ${land.quantity}`,
      reserved: sql`${inventoryLevel.reserved} + ${land.quantity}`,
    })
    .where(levelOf(land))
    .returning({ locationId: inventoryLevel.locationId })
  if (!level) return
  await ctx.tx.insert(inventoryAdjustment).values({
    id: newId(),
    storeId: ctx.storeId,
    variantId: land.variantId,
    locationId: level.locationId,
    delta: land.quantity,
    reason: 'other',
    note: land.note,
  })
}

/** A restored order wants its units again: the reverse of `releaseCommittedStock`. */
export async function recommitStock(ctx: StoreContext, move: StockMove): Promise<void> {
  if (move.quantity <= 0) return
  if (!(await isTracked(ctx, move.variantId))) return
  const land = await landing(ctx, move)
  await ctx.tx
    .update(inventoryLevel)
    .set({ reserved: sql`${inventoryLevel.reserved} + ${land.quantity}` })
    .where(levelOf(land))
}

/** Units the order no longer wants: committed drops, on hand stays. */
export async function releaseCommittedStock(ctx: StoreContext, move: StockMove): Promise<void> {
  if (move.quantity <= 0) return
  if (!(await isTracked(ctx, move.variantId))) return
  const land = await landing(ctx, move)
  await ctx.tx
    .update(inventoryLevel)
    .set({ reserved: sql`greatest(0, ${inventoryLevel.reserved} - ${land.quantity})` })
    .where(levelOf(land))
}

/**
 * An imported order taken over while still open (`order/takeover.ts`): its unpacked units are
 * counted back as on hand and committed together, so available stock stays exactly as imported
 * (the source platform had already taken them out of what it reported) while packing, cancelling
 * and editing move them like any order's. Logged as `other`.
 */
export async function holdTakenOverStock(ctx: StoreContext, move: StockMove): Promise<void> {
  if (move.quantity <= 0) return
  if (!(await isTracked(ctx, move.variantId))) return
  const land = await landing(
    ctx,
    move,
    'Imported order taken over: its units held as committed (available unchanged)',
  )
  const [level] = await ctx.tx
    .update(inventoryLevel)
    .set({
      onHand: sql`${inventoryLevel.onHand} + ${land.quantity}`,
      reserved: sql`${inventoryLevel.reserved} + ${land.quantity}`,
    })
    .where(levelOf(land))
    .returning({ locationId: inventoryLevel.locationId })
  if (!level) return
  await ctx.tx.insert(inventoryAdjustment).values({
    id: newId(),
    storeId: ctx.storeId,
    variantId: land.variantId,
    locationId: level.locationId,
    delta: land.quantity,
    reason: 'other',
    note: land.note,
  })
}
