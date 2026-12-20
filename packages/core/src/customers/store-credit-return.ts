/** SOURCE OF TRUTH: spent store credit coming back — WHAT: which credits an order's store credit payment was spent from (with their expiry dates), how a return of it is split so each part keeps its credit's date, and the date the cancel and refund dialogs pre-fill / WHY: credit given back on a cancel or a refund must not quietly turn expiring credit into credit that never expires (owner, 12 Nov 2026): staff choose again, pre-filled with the original date, and with no one to ask the original dates are kept. Loyalty points come back as points, always with their own date, or the shopper could spend them but not use them for rewards */
import { payment, refund, storeCreditEntry } from '@commerce/db'
import { and, asc, eq, inArray, ne, sum } from 'drizzle-orm'
import type { StoreContext } from '../context'
import { STORE_CREDIT_PROVIDER } from '../payments/split-tender'
import {
  openLots,
  type StoreCreditLedgerLine,
  storeCreditExpiryAt,
  storeCreditLastDay,
  storeCreditTimeZone,
} from './store-credit-expiry'

/** Part of an order's store credit payment: how much, and when the credit it came from expires. */
export type SpentStoreCreditPart = {
  amountPaise: number
  expiresAt: Date | null
  /** It came from loyalty points that run out (points that never do need no telling apart). */
  points?: true
}

/** One line of credit to give back: its amount and expiry, and whether that date was the original. */
export type StoreCreditReturnPiece = {
  amountPaise: number
  expiresAt: Date | null
  /** The original credit's date (it may have passed already: the credit then expires at once). */
  restoresSpent: boolean
  /** Loyalty points: the line is written as `loyalty`, so the points balance goes up again. */
  points?: true
}

/** What a held store credit payment reads once its amount is back on the balance. */
export const STORE_CREDIT_RELEASED = 'Order cancelled before it was paid'

/** Whose credit an order spent: the customer on its store credit `payment` ledger lines. */
async function spenderOf(ctx: StoreContext, orderId: string): Promise<string | null> {
  const [row] = await ctx.tx
    .select({ customerId: storeCreditEntry.customerId })
    .from(storeCreditEntry)
    .where(and(eq(storeCreditEntry.orderId, orderId), eq(storeCreditEntry.kind, 'payment')))
    .limit(1)
  return row?.customerId ?? null
}

/**
 * The parts the order's store credit payments were spent from, by replaying the customer's
 * ledger the way spending works (soonest expiry first, never-expiring credit last).
 */
async function spentStoreCreditParts(
  ctx: StoreContext,
  orderId: string,
): Promise<{ customerId: string | null; parts: SpentStoreCreditPart[] }> {
  const customerId = await spenderOf(ctx, orderId)
  if (!customerId) return { customerId: null, parts: [] }
  const lines: (StoreCreditLedgerLine & { orderId: string | null })[] = await ctx.tx
    .select({
      id: storeCreditEntry.id,
      amountPaise: storeCreditEntry.amountPaise,
      kind: storeCreditEntry.kind,
      expiresAt: storeCreditEntry.expiresAt,
      expiredEntryId: storeCreditEntry.expiredEntryId,
      orderId: storeCreditEntry.orderId,
    })
    .from(storeCreditEntry)
    .where(eq(storeCreditEntry.customerId, customerId))
    .orderBy(asc(storeCreditEntry.id))
  const points = new Set(lines.filter((l) => l.kind === 'loyalty').map((l) => l.id))
  const parts: SpentStoreCreditPart[] = []
  openLots(lines, (line, amountPaise, expiresAt, entryId) => {
    if (line.kind !== 'payment' || line.orderId !== orderId) return
    const isPoints = entryId !== null && points.has(entryId)
    parts.push({ amountPaise, expiresAt, ...(isPoints ? { points: true } : {}) })
  })
  return { customerId, parts }
}

/**
 * The date to pre-fill when spent credit comes back: the latest expiry among the parts, or null
 * (never expires) when any part came from credit that never expires. Undefined with no parts.
 */
function originalExpiry(parts: readonly SpentStoreCreditPart[]): Date | null | undefined {
  if (parts.length === 0) return undefined
  if (parts.some((p) => p.expiresAt === null)) return null
  return new Date(Math.max(...parts.map((p) => (p.expiresAt as Date).getTime())))
}

/**
 * Splits `amountPaise` of returned credit over the spent parts, skipping the first
 * `alreadyPaise` (returned before), most generous first: never-expiring parts, then the latest
 * expiry. Parts with the same date merge, points and other credit apart. Anything beyond the
 * parts never expires.
 */
export function splitReturn(
  parts: readonly SpentStoreCreditPart[],
  amountPaise: number,
  alreadyPaise = 0,
): SpentStoreCreditPart[] {
  const time = (d: Date | null) => (d ? d.getTime() : Number.POSITIVE_INFINITY)
  const ordered = [...parts].sort((a, b) => time(b.expiresAt) - time(a.expiresAt))
  const out: SpentStoreCreditPart[] = []
  let skip = alreadyPaise
  let left = amountPaise
  const push = (amount: number, expiresAt: Date | null, points?: true) => {
    const same = out.find((o) => time(o.expiresAt) === time(expiresAt) && o.points === points)
    if (same) same.amountPaise += amount
    else out.push({ amountPaise: amount, expiresAt, ...(points ? { points } : {}) })
  }
  for (const part of ordered) {
    if (left <= 0) break
    let available = part.amountPaise
    const skipped = Math.min(skip, available)
    skip -= skipped
    available -= skipped
    if (available <= 0) continue
    const take = Math.min(left, available)
    push(take, part.expiresAt, part.points)
    left -= take
  }
  if (left > 0) push(left, null)
  return out
}

/** Spent credit already given back on this order: released holds and refunds of store credit payments. */
async function returnedSpentPaise(ctx: StoreContext, orderId: string): Promise<number> {
  const paid = await ctx.tx
    .select({
      id: payment.id,
      status: payment.status,
      error: payment.error,
      amountPaise: payment.amountPaise,
    })
    .from(payment)
    .where(and(eq(payment.orderId, orderId), eq(payment.provider, STORE_CREDIT_PROVIDER)))
  // Counted from the payments: a released hold's ledger lines are part `release`, part `loyalty`.
  const released = paid
    .filter((p) => p.status === 'cancelled' && p.error === STORE_CREDIT_RELEASED)
    .reduce((n, p) => n + p.amountPaise, 0)
  const ids = paid.map((p) => p.id)
  const [refunded] = ids.length
    ? await ctx.tx
        .select({ total: sum(refund.amountPaise) })
        .from(refund)
        .where(and(inArray(refund.paymentId, ids), ne(refund.status, 'failed')))
    : [{ total: 0 }]
  return released + Number(refunded?.total ?? 0)
}

/**
 * The lines to give spent store credit back with. `expiresOn` is staff's choice in the cancel or
 * refund dialog: a day (`YYYY-MM-DD`, store time), or null for never. Left out (no one to ask: the
 * unpaid-order expiry, an edit), each part keeps the expiry of the credit it was spent from.
 * Loyalty points keep their own date either way: the choice is for the rest.
 */
export async function spentStoreCreditReturn(
  ctx: StoreContext,
  input: {
    orderId: string
    customerId: string
    amountPaise: number
    expiresOn?: string | null | undefined
    /** Part of the order's refunds and released holds on record that is not given back yet. */
    openPaise?: number | undefined
  },
): Promise<StoreCreditReturnPiece[]> {
  const chosen =
    input.expiresOn === undefined
      ? undefined
      : input.expiresOn
        ? storeCreditExpiryAt(input.expiresOn, await storeCreditTimeZone(ctx))
        : null
  const spent = await spentStoreCreditParts(ctx, input.orderId)
  // Another customer's credit, or none recorded: it comes back as credit that never expires.
  if (spent.customerId !== input.customerId) {
    return [{ amountPaise: input.amountPaise, expiresAt: chosen ?? null, restoresSpent: false }]
  }
  const already = (await returnedSpentPaise(ctx, input.orderId)) - (input.openPaise ?? 0)
  const pieces = splitReturn(spent.parts, input.amountPaise, already)
  if (chosen === undefined) return pieces.map((p) => ({ ...p, restoresSpent: true }))
  const points = pieces.filter((p) => p.points)
  const rest = input.amountPaise - points.reduce((n, p) => n + p.amountPaise, 0)
  return [
    ...(rest > 0 ? [{ amountPaise: rest, expiresAt: chosen, restoresSpent: false }] : []),
    ...points.map((p) => ({ ...p, restoresSpent: true })),
  ]
}

/**
 * For the cancel and refund dialogs: how much store credit the order spent, and the expiry to
 * pre-fill (`YYYY-MM-DD`, the latest date among what it was spent from), or null when any of it
 * never expires. Loyalty points are told apart (`pointsPaise`): they keep their own date.
 */
export async function storeCreditReturnDefault(
  ctx: StoreContext,
  orderId: string,
): Promise<{ spentPaise: number; pointsPaise: number; expiresOn: string | null }> {
  const { parts } = await spentStoreCreditParts(ctx, orderId)
  const total = (list: SpentStoreCreditPart[]) => list.reduce((s, p) => s + p.amountPaise, 0)
  const credit = parts.filter((p) => !p.points)
  const original = originalExpiry(credit)
  return {
    spentPaise: total(credit),
    pointsPaise: total(parts) - total(credit),
    expiresOn: original ? storeCreditLastDay(original, await storeCreditTimeZone(ctx)) : null,
  }
}
