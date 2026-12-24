/** SOURCE OF TRUTH: Quantity breaks gifts and add-ons in a cart — WHAT: prices every gift and add-on line on the server (`priceDealExtras`, run by every cart re-price, so the cart, checkout and placeOrder see it), puts a picked gift and ticked add-ons in a cart (`addDealExtras`), remembers a removed gift (`forgetDealGift`), and each deal as the cart's visitor gets it in an A/B test (`cartDeals`) / WHY: owner answers 23 Dec 2026: never trust the client's price, a gift only at its tier and in stock, idempotent on repeat */
import {
  type CartDealGift,
  cart,
  cartLine,
  discount,
  product,
  quantityBreakDeal,
  sellableStock,
  variant,
} from '@commerce/db'
import { tierGroupsOf } from '@commerce/money'
import { and, eq, inArray, isNotNull, sql } from 'drizzle-orm'
import type { StoreContext } from '../context'
import { linesIn } from '../discounts/evaluate'
import { type DiscountShopper, resolveCartDiscount, withCollections } from '../discounts/resolve'
import { tieredParts } from '../discounts/tiers'
import { dealArm, dealVersion } from './ab-test'
import {
  type ExtrasDeal,
  type ExtrasLine,
  type GiftVariant,
  nextGift,
  planDealExtras,
  reachedTier,
} from './extras'
import { dealState } from './schemas'
import { quantityBreaksState } from './settings'

/** Units sellable from stock now; null: not tracked (a gift card never is a gift here). */
const freeStockSql = sql<number | null>`case
  when ${variant.trackInventory} and not ${product.isGiftCard}
  then greatest(0, coalesce(${sellableStock.onHand}, 0) - coalesce(${sellableStock.reserved}, 0))
  end`

/**
 * The deals given, each in the version the cart's visitor gets (A/B), keyed by deal id. A deal
 * whose app is gone, paused or outside its dates reads as not live.
 */
export async function cartDeals(
  ctx: StoreContext,
  dealIds: readonly string[],
  visitorId: string | null,
): Promise<Map<string, ExtrasDeal>> {
  const out = new Map<string, ExtrasDeal>()
  if (dealIds.length === 0) return out
  const [{ installed }, rows] = await Promise.all([
    quantityBreaksState(ctx.tx, ctx.storeId),
    ctx.tx
      .select({ deal: quantityBreakDeal, d: discount })
      .from(quantityBreakDeal)
      .innerJoin(discount, eq(discount.id, quantityBreakDeal.discountId))
      .where(inArray(quantityBreakDeal.id, [...new Set(dealIds)])),
  ])
  for (const { deal, d } of rows) {
    const a = {
      live: installed && dealState(d) === 'active',
      tiers: d.tiers ?? [],
      gift: deal.gift,
      addon: deal.addon,
    }
    const v = dealVersion(a, deal.abTest, dealArm(deal.abTest, visitorId))
    out.set(deal.id, {
      id: deal.id,
      discountId: d.id,
      live: v.live,
      appliesTo: d.appliesTo,
      appliesToIds: d.appliesToIds,
      tiers: v.tiers,
      mode: d.tierCountMode ?? 'per_product',
      gift: v.gift,
      addon: v.addon,
    })
  }
  return out
}

/**
 * Bring every gift and add-on line to what the deal gives now: the gift at ₹0 with its tier's
 * quantity, an add-on at its deal price, anything else out of the cart; a gift that left comes
 * back, as picked, once its tier is met again. A cart with neither costs one small read.
 */
export async function priceDealExtras(
  ctx: StoreContext,
  cartId: string,
  /** placeOrder's code and contact; otherwise the cart's own code and email. */
  opts: { code?: string | null | undefined; shopper?: DiscountShopper | undefined } = {},
): Promise<void> {
  const [head] = await ctx.tx
    .select({
      visitorId: cart.visitorId,
      code: cart.discountCode,
      email: cart.email,
      picks: cart.dealGifts,
      // Written out in full: in a one-table select Drizzle drops the table names, and
      // `"cart_id" = "id"` inside the subquery then meant the line's own id, so this was always 0.
      extras: sql<number>`(select count(*)::int from "cart_line" cl where cl.cart_id = "cart"."id" and cl.deal_extra is not null)`,
    })
    .from(cart)
    .where(eq(cart.id, cartId))
  const picks = head?.picks ?? []
  if (!head || (head.extras === 0 && picks.every((p) => p.removed))) return
  const rows = await ctx.tx
    .select({
      id: cartLine.id,
      variantId: cartLine.variantId,
      productId: variant.productId,
      quantity: cartLine.quantity,
      unitPricePaise: cartLine.unitPricePaise,
      extra: cartLine.dealExtra,
      listPricePaise: variant.pricePaise,
      hidden: variant.hiddenOnStore,
      freeStock: freeStockSql,
    })
    .from(cartLine)
    .innerJoin(variant, eq(variant.id, cartLine.variantId))
    .innerJoin(product, eq(product.id, variant.productId))
    .leftJoin(sellableStock, eq(sellableStock.variantId, variant.id))
    .where(eq(cartLine.cartId, cartId))
  const dealIds = [
    ...rows.flatMap((r) => (r.extra ? [r.extra.dealId] : [])),
    ...picks.map((p) => p.dealId),
  ]
  const deals = await cartDeals(ctx, dealIds, head.visitorId)
  await markDisplaced(ctx, cartId, deals, {
    code: opts.code === undefined ? head.code : opts.code,
    shopper: opts.shopper ?? { email: head.email },
  })
  const giftProducts = [...deals.values()].flatMap(
    (d) => d.gift?.tiers.map((t) => t.productId) ?? [],
  )
  const withCols = await withCollections(ctx, rows)
  const lines: ExtrasLine[] = rows.map((r, i) => ({
    ...(withCols.lines[i] ?? { productId: r.productId, quantity: r.quantity, unitPricePaise: 0 }),
    id: r.id,
    variantId: r.variantId,
    extra: r.extra,
    listPricePaise: r.listPricePaise ?? r.unitPricePaise,
    // Hidden or unpriced since: never given or sold as an extra.
    freeStock: r.hidden || r.listPricePaise == null ? 0 : r.freeStock,
  }))
  const actions = planDealExtras({
    lines,
    deals,
    picks,
    giftVariants: await giftVariantsOf(ctx, giftProducts),
  })
  const byId = new Map(rows.map((r) => [r.id, r]))
  for (const a of actions) {
    if (a.kind === 'drop') {
      await ctx.tx
        .delete(cartLine)
        .where(and(eq(cartLine.id, a.lineId), eq(cartLine.cartId, cartId)))
    } else if (a.kind === 'keep') {
      const r = byId.get(a.lineId)
      if (r && r.unitPricePaise === a.unitPricePaise && r.quantity === a.quantity) continue
      await ctx.tx
        .update(cartLine)
        .set({ unitPricePaise: a.unitPricePaise, quantity: a.quantity, saleEndedFromPaise: null })
        .where(eq(cartLine.id, a.lineId))
    } else {
      await ctx.tx.insert(cartLine).values({
        storeId: ctx.storeId,
        cartId,
        variantId: a.variantId,
        quantity: a.quantity,
        unitPricePaise: 0,
        dealExtra: { dealId: a.dealId, kind: 'gift' },
      })
    }
  }
}

/** The gift products' variants that could be given now. */
async function giftVariantsOf(ctx: StoreContext, productIds: string[]): Promise<GiftVariant[]> {
  if (productIds.length === 0) return []
  const rows = await ctx.tx
    .select({
      id: variant.id,
      productId: variant.productId,
      freeStock: freeStockSql,
      hidden: variant.hiddenOnStore,
      price: variant.pricePaise,
    })
    .from(variant)
    .innerJoin(product, eq(product.id, variant.productId))
    .leftJoin(sellableStock, eq(sellableStock.variantId, variant.id))
    .where(and(inArray(variant.productId, [...new Set(productIds)]), isNotNull(variant.pricePaise)))
    .orderBy(variant.position)
  return rows
    .filter((r) => !r.hidden)
    .map(({ id, productId, freeStock }) => ({ id, productId, freeStock }))
}

/** Write the shopper's gift pick on one deal into the cart's list. */
async function savePick(ctx: StoreContext, cartId: string, pick: CartDealGift): Promise<void> {
  const [c] = await ctx.tx.select({ picks: cart.dealGifts }).from(cart).where(eq(cart.id, cartId))
  const rest = (c?.picks ?? []).filter((p) => p.dealId !== pick.dealId)
  await ctx.tx
    .update(cart)
    .set({ dealGifts: [...rest, pick] })
    .where(eq(cart.id, cartId))
}

/** The shopper removed a deal's gift: it does not come back on its own. */
export async function forgetDealGift(ctx: StoreContext, cartId: string, dealId: string) {
  const [c] = await ctx.tx.select({ picks: cart.dealGifts }).from(cart).where(eq(cart.id, cartId))
  const was = c?.picks?.find((p) => p.dealId === dealId)
  await savePick(ctx, cartId, { dealId, variantId: was?.variantId ?? null, removed: true })
}

/**
 * Put a deal's picked gift and ticked add-ons in the cart, beside the tier just added. Only ids
 * come from the browser: each line goes in at the variant's price and `priceDealExtras` then
 * prices it, or takes it out (gift out of stock, tier not met, not this deal's product). The tier
 * itself is never refused for its gift. A second add of the same gift or add-on changes nothing.
 */
export async function addDealExtras(
  ctx: StoreContext,
  cartId: string,
  req: {
    dealId: string
    giftVariantId?: string | null | undefined
    addonVariantIds?: readonly string[]
  },
): Promise<void> {
  const ids = [...new Set([req.giftVariantId ?? null, ...(req.addonVariantIds ?? [])])].filter(
    (id): id is string => id !== null,
  )
  if (ids.length > 0) {
    const found = await ctx.tx
      .select({ id: variant.id, productId: variant.productId, price: variant.pricePaise })
      .from(variant)
      .where(inArray(variant.id, ids))
    const of = new Map(found.map((v) => [v.id, v]))
    const lines = await ctx.tx
      .select({ id: cartLine.id, variantId: cartLine.variantId, extra: cartLine.dealExtra })
      .from(cartLine)
      .where(and(eq(cartLine.cartId, cartId), isNotNull(cartLine.dealExtra)))
    const mine = lines.filter((l) => l.extra?.dealId === req.dealId)
    const gift = req.giftVariantId ? of.get(req.giftVariantId) : undefined
    if (gift && gift.price != null) {
      const old = mine.filter((l) => l.extra?.kind === 'gift')
      if (old.length > 0) {
        await ctx.tx.delete(cartLine).where(
          inArray(
            cartLine.id,
            old.map((l) => l.id),
          ),
        )
      }
      await ctx.tx.insert(cartLine).values({
        storeId: ctx.storeId,
        cartId,
        variantId: gift.id,
        quantity: 1,
        unitPricePaise: gift.price,
        dealExtra: { dealId: req.dealId, kind: 'gift' },
      })
      await savePick(ctx, cartId, { dealId: req.dealId, variantId: gift.id, removed: false })
    }
    const had = new Set(mine.filter((l) => l.extra?.kind === 'addon').map((l) => l.variantId))
    for (const id of new Set(req.addonVariantIds ?? [])) {
      const v = of.get(id)
      if (!v || v.price == null || had.has(id)) continue
      await ctx.tx.insert(cartLine).values({
        storeId: ctx.storeId,
        cartId,
        variantId: v.id,
        quantity: 1,
        unitPricePaise: v.price,
        dealExtra: { dealId: req.dealId, kind: 'addon' },
      })
    }
  }
  await priceDealExtras(ctx, cartId)
}

/**
 * "Add N more to get your free gift": for each deal whose gift left the cart because it dropped
 * below the tier (and the shopper did not remove it), how many more items bring it back.
 */
export async function cartGiftNeeds(ctx: StoreContext, cartId: string): Promise<number[]> {
  const [c] = await ctx.tx
    .select({ picks: cart.dealGifts, visitorId: cart.visitorId })
    .from(cart)
    .where(eq(cart.id, cartId))
  const open = (c?.picks ?? []).filter((p) => !p.removed)
  if (open.length === 0) return []
  const rows = await ctx.tx
    .select({
      productId: variant.productId,
      variantId: cartLine.variantId,
      quantity: cartLine.quantity,
      unitPricePaise: cartLine.unitPricePaise,
      extra: cartLine.dealExtra,
    })
    .from(cartLine)
    .innerJoin(variant, eq(variant.id, cartLine.variantId))
    .where(eq(cartLine.cartId, cartId))
  const given = new Set(rows.flatMap((r) => (r.extra?.kind === 'gift' ? [r.extra.dealId] : [])))
  const deals = await cartDeals(
    ctx,
    open.map((p) => p.dealId),
    c?.visitorId ?? null,
  )
  const own = (
    await withCollections(
      ctx,
      rows.filter((r) => !r.extra),
    )
  ).lines
  return [...deals.values()].flatMap((d) => {
    if (!d.live || given.has(d.id)) return []
    const scoped = linesIn(own, d.appliesTo, d.appliesToIds)
    if (scoped.length === 0) return []
    const reached = reachedTier(own, d)
    const items = Math.max(0, ...tierGroupsOf(scoped, d.tiers, d.mode).map((g) => g.items))
    const next = nextGift(d.gift, reached, items)
    return next ? [next.needed] : []
  })
}

/**
 * A code in the cart that does not add up with a deal takes the deal's place: mark those deals so
 * their gift leaves and add-ons sell at their normal price. Costs a discount read only when the
 * cart has a code and a live deal with extras.
 */
async function markDisplaced(
  ctx: StoreContext,
  cartId: string,
  deals: Map<string, ExtrasDeal>,
  on: { code: string | null | undefined; shopper: DiscountShopper },
): Promise<void> {
  const live = [...deals.values()].filter((d) => d.live && (d.gift || d.addon))
  if (!on.code || live.length === 0) return
  const { outcome } = await resolveCartDiscount(ctx, cartId, on.code, on.shopper)
  const applied = new Set(tieredParts(outcome).map((p) => p.discount.id))
  for (const d of live) {
    if (d.discountId && !applied.has(d.discountId)) deals.set(d.id, { ...d, displaced: true })
  }
}
