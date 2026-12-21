/** SOURCE OF TRUTH: markReplacement, updateReplacement, removeReplacement, replacementView, replacementCandidates
 * WHAT:  "Mark as replacement" on an order: link it to the faulty order it replaces, keep the
 *        company's credit, the reason and whether the item came back, and work out one combined
 *        profit for the linked orders. Removing the link puts every figure back as it was.
 * WHY:   Owner, 15 Dec 2026: #1559 (imported from Shopify) was faulty, its credit paid for #2601,
 *        and the two read as two sales with a false profit.
 *        Marking never touches GST (no queue row, invoice or credit note), stock or messages.
 * WHERE: api routers/order-replacement.ts; figures: replacement-sql.ts; links: replacement-links.ts.
 */
import { customer, order, orderLine, orderNote, orderReplacement } from '@commerce/db'
import { and, desc, eq, inArray, isNotNull, isNull, ne, or, type SQL, sql } from 'drizzle-orm'
import { z } from 'zod'
import type { StoreContext } from '../context'
import { CommerceError } from '../errors'
import { isIsoDay } from '../payments/manual-collection'
import { markUnitsReplaced, undoReplacedUnits } from '../serials/replaced'
import { profitCosts, profitFacts } from './profit-service'
import {
  type ReplacementLink,
  refreshCarriedOver,
  replacementAfter,
  replacementBefore,
  replacementFamily,
} from './replacement-links'
import { type CombinedProfit, combineReplacementProfit } from './replacement-profit'

/** Marking was refused, in the words the admin shows. */
export class ReplacementNotAllowed extends CommerceError {
  constructor(message: string, storeId?: string) {
    super('REPLACEMENT_NOT_ALLOWED', message, { storeId })
  }
}

const DetailsShape = {
  reason: z.string().trim().max(500).nullish(),
  /** What the company credited for the faulty item, before GST; null when none (yet). */
  supplierCreditPaise: z.number().int().min(0).max(1_000_000_000).nullish(),
  itemState: z.enum(['waiting', 'received', 'not_returning']),
  /** The day the faulty item came back; needed with `received`. */
  itemReceivedOn: z.string().refine(isIsoDay, 'Pick a date').nullish(),
}
const needsDate = (v: { itemState: string; itemReceivedOn?: string | null | undefined }) =>
  v.itemState !== 'received' || Boolean(v.itemReceivedOn)
const DATE_NEEDED = { message: 'Pick the day the item came back', path: ['itemReceivedOn'] }

export const ReplacementDetailsSchema = z
  .object({ orderId: z.uuid(), ...DetailsShape })
  .refine(needsDate, DATE_NEEDED)
export const MarkReplacementSchema = z
  .object({ orderId: z.uuid(), replacesOrderId: z.uuid(), ...DetailsShape })
  .refine(needsDate, DATE_NEEDED)

type Details = Omit<z.infer<typeof ReplacementDetailsSchema>, 'orderId'>

const detailColumns = (d: Details) => ({
  reason: d.reason || null,
  supplierCreditPaise: d.supplierCreditPaise ?? null,
  itemState: d.itemState,
  itemReceivedOn: d.itemState === 'received' ? (d.itemReceivedOn ?? null) : null,
})

const orderColumns = {
  id: order.id,
  number: order.number,
  status: order.status,
  isTest: order.isTest,
  placedAt: order.placedAt,
  totalPaise: order.totalPaise,
  importedFrom: order.importedFrom,
  carriedOverPaise: order.carriedOverPaise,
}

/** Both orders locked (in id order, so two people linking at once cannot deadlock). */
async function lockPair(ctx: StoreContext, newId: string, oldId: string) {
  const rows = await ctx.tx
    .select(orderColumns)
    .from(order)
    .where(and(inArray(order.id, [newId, oldId]), eq(order.storeId, ctx.storeId)))
    .orderBy(order.id)
    .for('update')
  const made = rows.find((r) => r.id === newId)
  const old = rows.find((r) => r.id === oldId)
  if (!made || !old) throw new ReplacementNotAllowed('Order not found.', ctx.storeId)
  return { made, old }
}

const numberOf = async (ctx: StoreContext, id: string) => {
  const [o] = await ctx.tx.select({ number: order.number }).from(order).where(eq(order.id, id))
  return o?.number ?? 0
}

const note = (ctx: StoreContext, orderId: string, body: string, author: string) =>
  ctx.tx.insert(orderNote).values({ storeId: ctx.storeId, orderId, body, author })

/** Links `orderId` (the new order) to the old one it replaces. Throws ReplacementNotAllowed. */
export async function markReplacement(
  ctx: StoreContext,
  raw: z.input<typeof MarkReplacementSchema>,
  by: string,
): Promise<{ number: number; replacesNumber: number }> {
  const input = MarkReplacementSchema.parse(raw)
  const refuse = (message: string) => new ReplacementNotAllowed(message, ctx.storeId)
  if (input.orderId === input.replacesOrderId) {
    throw refuse('An order cannot replace itself.')
  }
  const { made, old } = await lockPair(ctx, input.orderId, input.replacesOrderId)
  for (const o of [made, old]) {
    if (o.status === 'draft') throw refuse('A draft cannot be linked until it is an order.')
    if (o.isTest) throw refuse(`#${o.number} is a test order.`)
  }
  if (made.status === 'cancelled') throw refuse(`#${made.number} is cancelled.`)
  if (old.placedAt > made.placedAt) {
    throw refuse(`#${old.number} was placed after #${made.number}, so it cannot be the old order.`)
  }
  const before = await replacementBefore(ctx, made.id)
  // An exchange made from a return already knows its old order: marking it saves that same link.
  if (before && (before.source === 'saved' || before.replacesOrderId !== old.id)) {
    throw refuse(
      `#${made.number} already replaces #${await numberOf(ctx, before.replacesOrderId)}.`,
    )
  }
  const after = await replacementAfter(ctx, old.id)
  if (after && after.orderId !== made.id) {
    throw refuse(
      `#${old.number} was already replaced by #${await numberOf(ctx, after.orderId)}. Remove that link first.`,
    )
  }
  const family = await replacementFamily(ctx, made.id)
  if (
    family.some(
      (l) => l.source === 'saved' && (l.orderId === old.id || l.replacesOrderId === old.id),
    )
  ) {
    throw refuse(`#${old.number} is already part of this chain of replacements.`)
  }
  await ctx.tx.insert(orderReplacement).values({
    storeId: ctx.storeId,
    orderId: made.id,
    replacesOrderId: old.id,
    createdBy: by,
    ...detailColumns(input),
  })
  await refreshCarriedOver(ctx, made.id)
  // An exchange made from a return names its own units (returns/replacement-order.ts).
  if (!before) {
    await markUnitsReplaced(ctx, { oldOrderId: old.id, newOrderId: made.id, author: by })
  }
  await note(ctx, made.id, `Marked as a replacement for order #${old.number}`, by)
  await note(ctx, old.id, `Replaced by order #${made.number}`, by)
  return { number: made.number, replacesNumber: old.number }
}

/**
 * Changes the company's credit, the reason or the item's state. `orderId` is the new order. An
 * exchange made from a return has no saved link yet: the first edit saves it.
 */
export async function updateReplacement(
  ctx: StoreContext,
  raw: z.input<typeof ReplacementDetailsSchema>,
  by: string,
): Promise<{ number: number; replacesNumber: number }> {
  const input = ReplacementDetailsSchema.parse(raw)
  const link = await replacementBefore(ctx, input.orderId)
  if (!link) throw new ReplacementNotAllowed('This order is not a replacement.', ctx.storeId)
  const { orderId, ...details } = input
  if (link.source === 'return') {
    return markReplacement(ctx, { ...input, replacesOrderId: link.replacesOrderId }, by)
  }
  await ctx.tx
    .update(orderReplacement)
    .set({ ...detailColumns(details), updatedAt: new Date() })
    .where(and(eq(orderReplacement.orderId, orderId), eq(orderReplacement.storeId, ctx.storeId)))
  await refreshCarriedOver(ctx, orderId)
  return {
    number: await numberOf(ctx, orderId),
    replacesNumber: await numberOf(ctx, link.replacesOrderId),
  }
}

/** "Remove replacement link": both orders count on their own again. `orderId` is the new order. */
export async function removeReplacement(
  ctx: StoreContext,
  orderId: string,
  by: string,
): Promise<{ number: number; replacesNumber: number }> {
  const link = await replacementBefore(ctx, orderId)
  if (link?.source !== 'saved') {
    throw new ReplacementNotAllowed('This order is not a replacement.', ctx.storeId)
  }
  const { made, old } = await lockPair(ctx, orderId, link.replacesOrderId)
  // Only this pair: in a chain, the links before and after it stay.
  await ctx.tx.delete(orderReplacement).where(eq(orderReplacement.orderId, orderId))
  await ctx.tx.update(order).set({ carriedOverPaise: null }).where(eq(order.id, orderId))
  await undoReplacedUnits(ctx, { oldOrderId: old.id, newOrderId: made.id, author: by })
  await note(ctx, made.id, `Replacement link to order #${old.number} removed`, by)
  await note(ctx, old.id, `Replacement link to order #${made.number} removed`, by)
  return { number: made.number, replacesNumber: old.number }
}

/** One order of the family, oldest first. */
export type ReplacementOrder = {
  id: string
  number: number
  placedAt: Date
  status: string
  imported: boolean
  totalPaise: number
  /** How much of it is the replaced order's money; null on the first order. */
  carriedOverPaise: number | null
}

export type ReplacementView = {
  /** The pair the card and its Edit speak about: this order as the new one, else as the old. */
  link: ReplacementLink
  /** This order is the new one of `link`. */
  isReplacement: boolean
  orders: ReplacementOrder[]
  /** One figure for all of them; null without permission to see profit. */
  profit: CombinedProfit | null
}

/** Everything the Replacement card shows; null for an order that is in no link. */
export async function replacementView(
  ctx: StoreContext,
  orderId: string,
  opts: { withProfit: boolean },
): Promise<ReplacementView | null> {
  const links = await replacementFamily(ctx, orderId)
  const link =
    links.find((l) => l.orderId === orderId) ?? links.find((l) => l.replacesOrderId === orderId)
  const first = links[0]
  if (!link || !first) return null
  const ids = [first.replacesOrderId, ...links.map((l) => l.orderId)]
  const rows = await ctx.tx.select(orderColumns).from(order).where(inArray(order.id, ids))
  const orders = ids.flatMap((id) => {
    const o = rows.find((r) => r.id === id)
    if (!o) return []
    const { importedFrom, isTest: _test, ...rest } = o
    return [{ ...rest, imported: importedFrom !== null }]
  })
  let profit: CombinedProfit | null = null
  if (opts.withProfit) {
    const facts = await profitFacts(ctx.tx, ids)
    const costs = await profitCosts(ctx.tx, ctx.storeId)
    const noCost = await ctx.tx
      .selectDistinct({ orderId: orderLine.orderId, title: orderLine.title })
      .from(orderLine)
      .where(
        and(
          inArray(orderLine.orderId, ids),
          isNull(orderLine.costAtSalePaise),
          eq(orderLine.giftCard, false),
        ),
      )
    profit = combineReplacementProfit(
      orders.flatMap((o) => {
        const f = facts.find((x) => x.orderId === o.id)
        return f
          ? [
              {
                id: o.id,
                number: o.number,
                imported: o.imported,
                noCostItems: noCost.filter((l) => l.orderId === o.id).flatMap((l) => l.title ?? []),
                input: { ...f, costs },
              },
            ]
          : []
      }),
    )
  }
  return { link, isReplacement: link.orderId === orderId, orders, profit }
}

/** An order the dialog offers as the old one. */
export type ReplacementCandidate = {
  id: string
  number: number
  placedAt: Date
  totalPaise: number
  imported: boolean
  name: string | null
  /** Placed by the same customer (or with the same email or phone) as the new order. */
  sameCustomer: boolean
  /** Its first item, so two orders of one customer can be told apart. */
  item: string | null
}

const CANDIDATES_MAX = 20

/**
 * Orders that could be the old one: the same customer's first, newest first. With `query`, any
 * order whose number starts with it. Never itself, a draft, a test order, an order placed later,
 * or one that is already replaced.
 */
export async function replacementCandidates(
  ctx: StoreContext,
  input: { orderId: string; query?: string | undefined },
): Promise<ReplacementCandidate[]> {
  const [o] = await ctx.tx
    .select({
      id: order.id,
      placedAt: order.placedAt,
      customerId: order.customerId,
      email: order.email,
      phone: order.phone,
    })
    .from(order)
    .where(and(eq(order.id, input.orderId), eq(order.storeId, ctx.storeId)))
  if (!o) return []
  const email = o.email?.trim().toLowerCase()
  const phone = o.phone?.replace(/\D/g, '').slice(-10)
  const same = or(
    o.customerId ? eq(order.customerId, o.customerId) : undefined,
    email ? sql`lower(${order.email}) = ${email}` : undefined,
    phone?.length === 10
      ? sql`right(regexp_replace(${order.phone}, '\\D', '', 'g'), 10) = ${phone}`
      : undefined,
  )
  const sameCustomer = sql<boolean>`coalesce(${same ?? sql`false`}, false)`
  const digits = input.query?.replace(/\D/g, '').slice(0, 9) ?? ''
  const match: SQL | undefined = digits
    ? sql`cast(${order.number} as text) like ${`${digits}%`}`
    : sameCustomer
  const rows = await ctx.tx
    .select({
      id: order.id,
      number: order.number,
      placedAt: order.placedAt,
      totalPaise: order.totalPaise,
      imported: sql<boolean>`${isNotNull(order.importedFrom)}`,
      name: customer.name,
      sameCustomer,
      item: sql<
        string | null
      >`(select l.title from order_line l where l.order_id = ${order.id} order by l.id limit 1)`,
    })
    .from(order)
    .leftJoin(customer, eq(customer.id, order.customerId))
    .where(
      and(
        eq(order.storeId, ctx.storeId),
        ne(order.id, o.id),
        ne(order.status, 'draft'),
        eq(order.isTest, false),
        sql`${order.placedAt} <= (select x.placed_at from "order" x where x.id = ${o.id})`,
        sql`not exists (select 1 from order_replacement r where r.replaces_order_id = ${order.id})`,
        match,
      ),
    )
    .orderBy(desc(sameCustomer), digits ? order.number : desc(order.placedAt))
    .limit(CANDIDATES_MAX)
  return rows
}
