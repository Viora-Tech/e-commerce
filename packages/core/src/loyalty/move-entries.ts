/** SOURCE OF TRUTH: loyalty entries changing customer — WHAT: an order's waiting points when staff move the order to another customer, and a merged customer's points history when both held the same once-only points (sign-up, a product's review, a year's birthday) / WHY: waiting points must land with whoever the order belongs to, and the once-only indexes allow one of each per customer, so a merge keeps one set instead of failing */
import { loyaltyEntry, loyaltyReferral, order } from '@commerce/db'
import { and, eq, inArray, ne, sql } from 'drizzle-orm'
import type { StoreContext } from '../context'
import { ledgerLots, takePoints } from './balance'
import { loyaltyLots, pointsSummary } from './ledger'
import { canUseProgram } from './member'
import { POINT_PAISE } from './settings'
import { loyaltyState } from './state'

type EntryRow = typeof loyaltyEntry.$inferSelect

/** Whether the order is the customer's first that counts (as `planFirstOrderBonus` reads it). */
async function isFirstOrder(ctx: StoreContext, orderId: string, customerId: string) {
  const [earlier] = await ctx.tx
    .select({ id: order.id })
    .from(order)
    .where(
      and(
        eq(order.customerId, customerId),
        ne(order.id, orderId),
        sql`${order.status} not in ('draft', 'cancelled')`,
        eq(order.isTest, false),
        sql`${order.placedAt} < (select placed_at from "order" where id = ${orderId})`,
      ),
    )
    .limit(1)
  return earlier === undefined
}

/**
 * The order now belongs to `toId`: its waiting points go with it. Cancelled instead when the new
 * customer is outside the program, or the entry is a once-only bonus they cannot have (they had
 * it, it is not their first order, or it is the old customer's referral); the old customer can
 * then still earn that bonus on another order. Credited points stay where they are.
 */
export async function moveOrderPoints(
  ctx: StoreContext,
  orderId: string,
  fromId: string,
  toId: string,
): Promise<void> {
  // The friend's referral waits for an order that is theirs.
  await ctx.tx
    .update(loyaltyReferral)
    .set({ status: 'pending', friendOrderId: null, availableAt: null })
    .where(
      and(
        eq(loyaltyReferral.friendOrderId, orderId),
        eq(loyaltyReferral.friendId, fromId),
        eq(loyaltyReferral.status, 'friend_ordered'),
      ),
    )
  const waiting = await ctx.tx
    .select()
    .from(loyaltyEntry)
    .where(
      and(
        eq(loyaltyEntry.orderId, orderId),
        eq(loyaltyEntry.customerId, fromId),
        eq(loyaltyEntry.status, 'pending'),
      ),
    )
    .for('update')
  if (waiting.length === 0) return
  const { settings } = await loyaltyState(ctx.tx, ctx.storeId)
  const open = await canUseProgram(ctx, toId, settings)
  for (const e of waiting) {
    const moves = open && (e.earnKey === null || (await canTakeBonus(ctx, e, orderId, toId)))
    await ctx.tx
      .update(loyaltyEntry)
      .set(moves ? { customerId: toId } : { status: 'cancelled', earnKey: null })
      .where(eq(loyaltyEntry.id, e.id))
  }
}

async function canTakeBonus(ctx: StoreContext, e: EntryRow, orderId: string, toId: string) {
  if (e.source === 'referral' || !e.earnKey) return false
  const [had] = await ctx.tx
    .select({ id: loyaltyEntry.id })
    .from(loyaltyEntry)
    .where(and(eq(loyaltyEntry.customerId, toId), eq(loyaltyEntry.earnKey, e.earnKey)))
    .limit(1)
  return !had && (await isFirstOrder(ctx, orderId, toId))
}

/** What makes an entry once-only for its customer, as one string; null when it may repeat. */
function onceKey(e: EntryRow): string | null {
  if (e.earnKey) return `key:${e.earnKey}`
  if (e.source === 'review' && e.productId) return `review:${e.productId}`
  if (e.source === 'birthday' && e.year !== null) return `birthday:${e.year}`
  return null
}

const FREED = { earnKey: null, productId: null, year: null }

/**
 * Before a merge moves anything: of the once-only points both customers hold, the merged one's
 * are dropped (waiting ones cancelled), and a cancelled entry on the kept side gives way to a
 * live one. Frees the once-only marks so every row can move, and returns how many of the merged
 * customer's duplicate points are still unspent, to take off once their balance has moved.
 */
export async function dropDuplicatePoints(
  ctx: StoreContext,
  keptId: string,
  mergedId: string,
  now: Date,
): Promise<number> {
  const rows = await ctx.tx
    .select()
    .from(loyaltyEntry)
    .where(inArray(loyaltyEntry.customerId, [keptId, mergedId]))
  if (!rows.some((e) => e.customerId === mergedId)) return 0
  const keptBy = new Map<string, EntryRow>()
  for (const e of rows) {
    const key = e.customerId === keptId ? onceKey(e) : null
    if (key) keptBy.set(key, e)
  }
  const reversed = new Set(rows.map((e) => e.earnKey))
  const { lots } = await loyaltyLots(ctx, mergedId, now)
  const inCredit = new Map(lots.map((l) => [l.entryId, l.remainingPaise / POINT_PAISE]))
  const inLedger = new Map(
    (await ledgerLots(ctx, mergedId, now)).map((l) => [l.entryId, l.remaining]),
  )
  let unspent = 0
  for (const e of rows) {
    const key = e.customerId === mergedId ? onceKey(e) : null
    const twin = key ? keptBy.get(key) : undefined
    if (!twin) continue
    const keepTheirs = twin.status === 'cancelled' && e.status !== 'cancelled'
    const drop = keepTheirs ? twin : e
    await ctx.tx
      .update(loyaltyEntry)
      .set({ ...FREED, ...(drop.status === 'pending' ? { status: 'cancelled' as const } : {}) })
      .where(eq(loyaltyEntry.id, drop.id))
    if (keepTheirs || e.status !== 'credited' || e.points <= 0) continue
    if (reversed.has(`reversal:${e.id}`)) continue
    unspent += e.storeCreditEntryId
      ? // Credit that never expires is not followed line by line; the total below caps it.
        (inCredit.get(e.storeCreditEntryId) ?? (e.expiresAt ? 0 : e.points))
      : (inLedger.get(e.id) ?? 0)
  }
  const held = (await pointsSummary(ctx, mergedId, 0, now)).points
  return Math.min(Math.floor(unspent), held)
}

/** Takes the duplicate points (`dropDuplicatePoints`) off the kept customer, with the reason. */
export async function takeDuplicatePoints(
  ctx: StoreContext,
  keptId: string,
  points: number,
  staffEmail: string | null,
  now: Date,
): Promise<void> {
  if (points <= 0) return
  await takePoints(
    ctx,
    {
      customerId: keptId,
      points,
      source: 'reversal',
      reason: 'Customers merged: once-only points both had already earned count once',
      staffEmail,
      upTo: true,
    },
    now,
  )
}
