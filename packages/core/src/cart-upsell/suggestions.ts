/** SOURCE OF TRUTH: "Suggestions picked by AI", the merchant's side — WHAT: saves what AI proposed for a product, lists it by tab, approves one or every checked product, and saves picks changed by hand / WHY: shoppers see only `live`, and this file is the only writer of it, always after the merchant said yes and with the picks checked against the store again */
import {
  type CartSuggestionLeftOut,
  type CartSuggestionPick,
  type CartSuggestionStatus,
  cartSuggestion,
  cartSuggestionNever,
  product,
} from '@commerce/db'
import { and, asc, eq, inArray, isNotNull, sql } from 'drizzle-orm'
import { productFirstImages } from '../cart/cart'
import type { StoreContext } from '../context'
import { suggestible } from './suggestion-facts'
import { neverSuggestIds, neverSuggestList } from './suggestion-never'
import { MAX_EDITED_PICKS } from './suggestion-rules'
import { CartSuggestionsRefused } from './suggestion-runs'

/** Never suggest products named on a product's "Left out, and why". */
const NEVER_SHOWN = 5

export const SUGGESTION_TABS = ['to_check', 'needs_look', 'nothing_fits', 'live'] as const
export type SuggestionTab = (typeof SUGGESTION_TABS)[number]

type Titles = Map<string, { title: string; active: boolean }>

async function titlesOf(ctx: StoreContext, ids: string[]): Promise<Titles> {
  const unique = [...new Set(ids)]
  if (!unique.length) return new Map()
  const rows = await ctx.tx
    .select({ id: product.id, title: product.title, status: product.status })
    .from(product)
    .where(inArray(product.id, unique))
  return new Map(rows.map((r) => [r.id, { title: r.title, active: r.status === 'active' }]))
}

const sameProducts = (a: CartSuggestionPick[], b: CartSuggestionPick[]) =>
  a.length === b.length && a.every((p, i) => p.productId === b[i]?.productId)

/**
 * Saves what AI proposed for a product. Never writes `live`: approved picks stay in the cart
 * until the merchant approves the new ones. Unless the run was told to include them, a product
 * approved or changed by hand since the run started is left exactly as it is. The same picks as
 * the approved ones need no second approval.
 */
export async function saveProposal(
  ctx: StoreContext,
  productId: string,
  answer: { picks: CartSuggestionPick[]; leftOut: CartSuggestionLeftOut[]; check: string | null },
  includeApproved: boolean,
): Promise<void> {
  const [row] = await ctx.tx
    .select({ id: cartSuggestion.id, live: cartSuggestion.live, edited: cartSuggestion.edited })
    .from(cartSuggestion)
    .where(eq(cartSuggestion.productId, productId))
    .for('update')
  if (row && !includeApproved && (row.live !== null || row.edited)) return
  const [titles, never] = await Promise.all([
    titlesOf(
      ctx,
      answer.picks.map((p) => p.productId),
    ),
    neverSuggestIds(ctx.tx),
  ])
  const picks = answer.picks.filter(
    (p) => p.productId !== productId && titles.get(p.productId)?.active && !never.has(p.productId),
  )
  const status: CartSuggestionStatus =
    row?.live?.length && sameProducts(row.live, picks)
      ? 'live'
      : !picks.length
        ? 'nothing_fits'
        : answer.check
          ? 'needs_look'
          : 'to_check'
  const now = new Date()
  const values = {
    status,
    picks,
    leftOut: answer.leftOut,
    check: status === 'needs_look' ? answer.check : null,
    edited: false,
    pickedAt: now,
    updatedAt: now,
  }
  await ctx.tx
    .insert(cartSuggestion)
    .values({ storeId: ctx.storeId, productId, ...values })
    .onConflictDoUpdate({
      target: [cartSuggestion.storeId, cartSuggestion.productId],
      set: values,
      // A row added between the read above and here by the merchant's own edit wins.
      ...(includeApproved
        ? {}
        : { setWhere: sql`${cartSuggestion.live} is null and not ${cartSuggestion.edited}` }),
    })
}

export type SuggestionCounts = Record<SuggestionTab, number>

const tabWhere = (tab: SuggestionTab) =>
  and(
    suggestible,
    // Live is what shoppers see now, also while newer picks for the product wait to be checked.
    tab === 'live' ? isNotNull(cartSuggestion.live) : eq(cartSuggestion.status, tab),
  )

export async function suggestionCounts(ctx: StoreContext): Promise<SuggestionCounts> {
  const n = (tab: SuggestionTab) =>
    sql<number>`(count(*) filter (where ${
      tab === 'live' ? isNotNull(cartSuggestion.live) : eq(cartSuggestion.status, tab)
    }))::int`
  const [row] = await ctx.tx
    .select({
      to_check: n('to_check'),
      needs_look: n('needs_look'),
      nothing_fits: n('nothing_fits'),
      live: n('live'),
    })
    .from(cartSuggestion)
    .innerJoin(product, eq(product.id, cartSuggestion.productId))
    .where(suggestible)
  return row ?? { to_check: 0, needs_look: 0, nothing_fits: 0, live: 0 }
}

export type SuggestionRow = {
  productId: string
  title: string
  status: SuggestionTab
  /** Titles of what the cart offers, in order (the approved ones on the Live tab). */
  picks: { productId: string; title: string }[]
  check: string | null
  /** Titles left out because they come in the box. */
  inBox: string[]
  /** Titles past orders hold with this product. */
  together: string[]
  edited: boolean
  /** Approved picks are in the cart now. */
  isLive: boolean
}

/** One tab's products, by title, a page at a time. */
export async function listSuggestions(
  ctx: StoreContext,
  input: { tab: SuggestionTab; page: number; perPage: number },
): Promise<{ items: SuggestionRow[]; total: number }> {
  const [rows, counts, never] = await Promise.all([
    ctx.tx
      .select({ row: cartSuggestion, title: product.title })
      .from(cartSuggestion)
      .innerJoin(product, eq(product.id, cartSuggestion.productId))
      .where(tabWhere(input.tab))
      .orderBy(asc(product.title), asc(product.id))
      .limit(input.perPage)
      .offset((input.page - 1) * input.perPage),
    suggestionCounts(ctx),
    neverSuggestIds(ctx.tx),
  ])
  const shown = rows.map(({ row, title }) => ({
    row,
    title,
    picks: input.tab === 'live' ? (row.live ?? []) : row.picks,
  }))
  const titles = await titlesOf(
    ctx,
    shown.flatMap((s) => [...s.picks, ...s.row.leftOut].map((p) => p.productId)),
  )
  const named = (ids: string[]) => ids.flatMap((id) => titles.get(id)?.title ?? [])
  return {
    total: counts[input.tab],
    items: shown.map(({ row, title, picks }) => {
      // As the cart shows them: without a product taken off sale or never to be suggested.
      const sold = picks.filter((p) => titles.get(p.productId)?.active && !never.has(p.productId))
      return {
        productId: row.productId,
        title,
        status: input.tab,
        picks: sold.map((p) => ({
          productId: p.productId,
          title: titles.get(p.productId)?.title ?? '',
        })),
        check: input.tab === 'live' ? null : row.check,
        inBox: named(row.leftOut.filter((l) => l.why === 'in_box').map((l) => l.productId)),
        together: named(sold.filter((p) => p.together).map((p) => p.productId)),
        edited: row.edited,
        isLive: row.live !== null,
      }
    }),
  }
}

/**
 * Puts proposals live: the picks that are still on sale and not on the Never suggest list, in
 * order. Products left with none are not approved. One statement, so approving 2,000 products
 * takes one write and empties the storefront's cache once.
 */
async function approveWhere(
  ctx: StoreContext,
  userId: string,
  which: ReturnType<typeof sql>,
): Promise<string[]> {
  const rows = await ctx.tx.execute<{ product_id: string }>(sql`
    with checked as (
      select cs.id, jsonb_agg(e.pick order by e.n) as picks
      from ${cartSuggestion} cs
      join ${product} own on own.id = cs.product_id and own.status = 'active'
      cross join lateral jsonb_array_elements(cs.picks) with ordinality as e(pick, n)
      join ${product} p on p.id = (e.pick->>'productId')::uuid and p.status = 'active'
      where ${which} and p.id <> cs.product_id
        and not exists (select 1 from ${cartSuggestionNever} nv where nv.product_id = p.id)
      group by cs.id
    )
    update ${cartSuggestion} cs
    set picks = checked.picks, live = checked.picks, status = 'live', check_note = null,
        approved_at = now(), approved_by = ${userId}, updated_at = now()
    from checked where cs.id = checked.id
    returning cs.product_id`)
  return rows.map((r) => r.product_id)
}

/** Approves one product's picks, whether or not they were marked to look at. */
export async function approveSuggestion(
  ctx: StoreContext,
  productId: string,
  userId: string,
): Promise<void> {
  const done = await approveWhere(
    ctx,
    userId,
    sql`cs.product_id = ${productId} and cs.status in ('to_check', 'needs_look')`,
  )
  if (!done.length) {
    throw new CartSuggestionsRefused(
      'picks',
      'None of these picks are on sale any more. Pick again or choose them yourself.',
    )
  }
}

/**
 * Approves everything in "To check" that was there when the merchant's page loaded (`asOf`): a
 * product picked for since then was never on their screen. "Needs a look" is never included.
 */
export async function approveAllSuggestions(
  ctx: StoreContext,
  input: { asOf: Date; userId: string },
): Promise<number> {
  const done = await approveWhere(
    ctx,
    input.userId,
    sql`cs.status = 'to_check' and cs.picked_at <= ${input.asOf.toISOString()}::timestamptz`,
  )
  return done.length
}

/** Drops a newer proposal: the approved picks stay as they are. */
export async function keepApprovedSuggestion(ctx: StoreContext, productId: string): Promise<void> {
  await ctx.tx
    .update(cartSuggestion)
    .set({
      status: 'live',
      picks: sql`${cartSuggestion.live}`,
      check: null,
      updatedAt: new Date(),
    })
    .where(and(eq(cartSuggestion.productId, productId), isNotNull(cartSuggestion.live)))
}

/**
 * Saves the merchant's own list for a product and puts it live; an empty list takes the
 * product's picks out of the cart. Every product must be this store's, on sale and not on the
 * Never suggest list. AI's reason stays with the picks it made.
 */
export async function saveEditedSuggestion(
  ctx: StoreContext,
  input: { productId: string; productIds: string[]; userId: string },
): Promise<void> {
  const ids = [...new Set(input.productIds)]
    .filter((id) => id !== input.productId)
    .slice(0, MAX_EDITED_PICKS)
  const [own, titles, never] = await Promise.all([
    ctx.tx
      .select({ id: product.id })
      .from(product)
      .where(and(eq(product.id, input.productId), suggestible)),
    titlesOf(ctx, ids),
    neverSuggestIds(ctx.tx),
  ])
  if (!own.length) throw new CartSuggestionsRefused('picks', 'This product is not on sale.')
  const blocked = ids.find((id) => never.has(id))
  if (blocked) {
    throw new CartSuggestionsRefused(
      'picks',
      `"${titles.get(blocked)?.title ?? 'A product'}" is on your Never suggest list.`,
    )
  }
  const off = ids.find((id) => !titles.get(id)?.active)
  if (off) {
    throw new CartSuggestionsRefused(
      'picks',
      `"${titles.get(off)?.title ?? 'A product'}" is not on sale. Remove it first.`,
    )
  }
  const [row] = await ctx.tx
    .select({ picks: cartSuggestion.picks, live: cartSuggestion.live })
    .from(cartSuggestion)
    .where(eq(cartSuggestion.productId, input.productId))
  const known = new Map([...(row?.live ?? []), ...(row?.picks ?? [])].map((p) => [p.productId, p]))
  const picks = ids.map((id) => known.get(id) ?? { productId: id, reason: '' })
  const now = new Date()
  const status: CartSuggestionStatus = picks.length ? 'live' : 'nothing_fits'
  // Inserted without `live`, then updated: the storefront's cache trigger watches the update.
  await ctx.tx
    .insert(cartSuggestion)
    .values({ storeId: ctx.storeId, productId: input.productId })
    .onConflictDoNothing()
  await ctx.tx
    .update(cartSuggestion)
    .set({
      picks,
      live: picks.length ? picks : null,
      status,
      check: null,
      edited: true,
      approvedAt: now,
      approvedBy: input.userId,
      updatedAt: now,
    })
    .where(eq(cartSuggestion.productId, input.productId))
}

type Named = { productId: string; title: string; imageUrl: string | null; reason: string }

export type SuggestionDetail = {
  productId: string
  title: string
  status: CartSuggestionStatus | null
  picks: Named[]
  leftOut: (Named & { why: 'in_box' | 'fit' | 'never' })[]
  check: string | null
  edited: boolean
  isLive: boolean
  /** Newer picks wait here while the approved ones stay in the cart. */
  hasNewer: boolean
}

/** One product's suggestions to change by hand; null when the store has no such product on sale. */
export async function getSuggestion(
  ctx: StoreContext,
  productId: string,
): Promise<SuggestionDetail | null> {
  const [own] = await ctx.tx
    .select({ title: product.title, row: cartSuggestion })
    .from(product)
    .leftJoin(cartSuggestion, eq(cartSuggestion.productId, product.id))
    .where(and(eq(product.id, productId), suggestible))
  if (!own) return null
  const never = (await neverSuggestList(ctx.tx)).filter((n) => n.id !== productId)
  const neverIds = new Set(never.map((n) => n.id))
  const ids = [...(own.row?.picks ?? []), ...(own.row?.leftOut ?? [])].map((p) => p.productId)
  const [titles, images] = await Promise.all([
    titlesOf(ctx, ids),
    productFirstImages(ctx, [...new Set([...ids, ...neverIds])]),
  ])
  const named = <T extends { productId: string; reason: string }>(p: T) => ({
    ...p,
    title: titles.get(p.productId)?.title ?? '',
    imageUrl: images.get(p.productId) ?? null,
  })
  const offered = (p: { productId: string }) =>
    titles.get(p.productId)?.active && !neverIds.has(p.productId)
  return {
    productId,
    title: own.title,
    status: own.row?.status ?? null,
    picks: (own.row?.picks ?? []).filter(offered).map(named),
    leftOut: [
      ...(own.row?.leftOut ?? []).filter(offered).map(named),
      ...never.slice(0, NEVER_SHOWN).map((n) => ({
        productId: n.id,
        title: n.title,
        imageUrl: images.get(n.id) ?? null,
        why: 'never' as const,
        reason: '',
      })),
    ],
    check: own.row?.check ?? null,
    edited: own.row?.edited ?? false,
    isLive: (own.row?.live ?? null) !== null,
    hasNewer: (own.row?.live ?? null) !== null && own.row?.status !== 'live',
  }
}
