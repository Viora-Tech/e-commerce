import {
  cart,
  cartLine,
  collectionProduct,
  discount,
  discountUsage,
  order,
  variant,
} from '@commerce/db'
import { and, count, eq, inArray, isNull, or, type SQL } from 'drizzle-orm'
import type { StoreContext } from '../context'
import { dealArmRules } from '../quantity-breaks/ab-rules'
import { combineDiscounts } from './combine'
import { firstOrderFor, orderPhoneForms, shopperFor } from './eligibility'
import {
  type DiscountCart,
  type DiscountContext,
  type DiscountOutcome,
  type DiscountRule,
  evaluateDiscount,
  isTiered,
  normaliseCode,
} from './evaluate'
import { type TierNudge, tierNudges } from './tiers'

export type ResolvedDiscount = Extract<DiscountOutcome, { ok: true }>

/** Why a typed code was refused; deliberately coarse so codes cannot be probed. */
export type CodeRejection =
  | 'invalid'
  | 'not_applicable'
  | 'min_subtotal'
  | 'min_quantity'
  | 'not_eligible'
  /** "First-time buyers only", and this shopper has a paid order already. */
  | 'first_order_only'
  | 'limit_reached'

/** Who is checking out, as far as the caller knows. */
export type DiscountShopper = {
  email?: string | null | undefined
  /** The checkout's phone: "first-time buyers only" also finds earlier orders by it. */
  phone?: string | null | undefined
  /** Delivery state code, once an address is entered. */
  stateCode?: string | null | undefined
  now?: Date
}

export type CodeCheck =
  | { ok: true; outcome: ResolvedDiscount }
  | { ok: false; reason: CodeRejection }

/**
 * Cart lines in the shape the evaluator wants, each with the collections its
 * product belongs to, so a discount scoped to collections can find its lines.
 * Membership is read from `collection_product`, the same rows the storefront
 * lists collections from: manual picks, and automatic collections' rule matches
 * as `syncAutomaticCollection` materialised them. Draft collections count too,
 * so a hidden collection can target a discount.
 */
export async function loadDiscountCart(ctx: StoreContext, cartId: string): Promise<DiscountCart> {
  const rows = await ctx.tx
    .select({
      productId: variant.productId,
      variantId: cartLine.variantId,
      quantity: cartLine.quantity,
      unitPricePaise: cartLine.unitPricePaise,
    })
    .from(cartLine)
    .innerJoin(variant, eq(variant.id, cartLine.variantId))
    // A Quantity breaks gift or add-on is already priced by its deal: it takes no other discount
    // and never counts toward a tier (owner, 23 Dec 2026).
    .where(and(eq(cartLine.cartId, cartId), isNull(cartLine.dealExtra)))
  return withCollections(ctx, rows)
}

/**
 * Lines the caller priced (a cart, an admin draft order) in the evaluator's shape, each with
 * the collections its product is in.
 */
export async function withCollections(
  ctx: StoreContext,
  rows: {
    productId: string
    variantId?: string | undefined
    quantity: number
    unitPricePaise: number
  }[],
  shippingPaise = 0,
): Promise<DiscountCart> {
  const collectionsByProduct = await productCollections(ctx, [
    ...new Set(rows.map((r) => r.productId)),
  ])
  const lines = rows.map((r) => ({
    ...r,
    collectionIds: collectionsByProduct.get(r.productId) ?? [],
  }))
  return { lines, shippingPaise }
}

/** Collection ids per product, for the products given. */
async function productCollections(
  ctx: StoreContext,
  productIds: string[],
): Promise<Map<string, string[]>> {
  const byProduct = new Map<string, string[]>()
  if (productIds.length === 0) return byProduct
  const rows = await ctx.tx
    .select({
      productId: collectionProduct.productId,
      collectionId: collectionProduct.collectionId,
    })
    .from(collectionProduct)
    .where(inArray(collectionProduct.productId, productIds))
  for (const r of rows) {
    byProduct.set(r.productId, [...(byProduct.get(r.productId) ?? []), r.collectionId])
  }
  return byProduct
}

export async function findDiscountByCode(
  ctx: StoreContext,
  code: string,
): Promise<DiscountRule | null> {
  const [row] = await ctx.tx
    .select()
    .from(discount)
    .where(and(eq(discount.code, normaliseCode(code)), eq(discount.kind, 'code')))
  return row ?? null
}

export async function listAutomaticDiscounts(ctx: StoreContext): Promise<DiscountRule[]> {
  return ctx.tx
    .select()
    .from(discount)
    .where(and(eq(discount.kind, 'automatic'), eq(discount.status, 'active')))
}

/**
 * Times this shopper already redeemed the discount: by the lower-cased email, or by the phone
 * on the order that used it (owner, 24 Nov 2026: a new email per order must not reuse a
 * one-per-customer code). An Indian mobile matches however it was written (+91, 0, spaces),
 * the same spellings "first-time buyers only" tries (`orderPhoneForms`).
 */
export async function customerUsageCount(
  ctx: StoreContext,
  discountId: string,
  email: string | null | undefined,
  phone?: string | null | undefined,
): Promise<number> {
  const who: SQL[] = []
  const mail = email?.trim().toLowerCase()
  if (mail) who.push(eq(discountUsage.email, mail))
  const phones = orderPhoneForms(phone)
  if (phones.length > 0) who.push(inArray(order.phone, phones))
  if (who.length === 0) return 0
  const [row] = await ctx.tx
    .select({ n: count() })
    .from(discountUsage)
    .innerJoin(order, eq(order.id, discountUsage.orderId))
    .where(
      and(
        eq(discountUsage.discountId, discountId),
        // An unpaid checkout draft's noted use does not count (discounts/usage.ts), nor does
        // a cancelled order's (it gave the use back).
        eq(discountUsage.counted, true),
        or(...who),
      ),
    )
  return row?.n ?? 0
}

function toCodeRejection(reason: Exclude<DiscountOutcome, { ok: true }>['reason']): CodeRejection {
  switch (reason) {
    case 'min_subtotal':
      return 'min_subtotal'
    case 'min_quantity':
      return 'min_quantity'
    case 'customer_not_eligible':
      return 'not_eligible'
    case 'not_first_order':
      return 'first_order_only'
    case 'usage_limit':
    case 'customer_limit':
      return 'limit_reached'
    case 'region':
    case 'no_eligible_items':
      return 'not_applicable'
    default:
      // disabled / not started / expired all read as "no such code" to the shopper.
      return 'invalid'
  }
}

/** The evaluator's context for one rule: the clock, this shopper's uses, who and where. */
async function contextFor(
  ctx: StoreContext,
  rule: DiscountRule,
  opts: DiscountShopper,
  customer: DiscountContext['customer'],
  firstOrder: boolean | undefined,
): Promise<DiscountContext> {
  return {
    now: opts.now,
    customerUses: await customerUsageCount(ctx, rule.id, opts.email, opts.phone),
    customer,
    firstOrder,
    stateCode: opts.stateCode,
  }
}

/** Validate a typed code against a cart. Used by the storefront and by checkout. */
export async function checkDiscountCode(
  ctx: StoreContext,
  cartId: string,
  code: string,
  opts: DiscountShopper = {},
): Promise<CodeCheck> {
  return checkCodeOn(ctx, () => loadDiscountCart(ctx, cartId), code, opts)
}

/**
 * Validate a typed code against lines the caller loads once the code exists: the storefront
 * cart above, or an admin draft order (`order/draft-discount.ts`). Same rules, same
 * per-customer count, same coarse rejection.
 */
export async function checkCodeOn(
  ctx: StoreContext,
  loadCart: () => Promise<DiscountCart>,
  code: string,
  opts: DiscountShopper = {},
): Promise<CodeCheck> {
  const rule = await findDiscountByCode(ctx, code)
  if (!rule) return { ok: false, reason: 'invalid' }
  const [dc, customer, firstOrder] = await Promise.all([
    loadCart(),
    shopperFor(ctx.tx, opts.email, [rule], opts.now),
    firstOrderFor(ctx.tx, opts, [rule]),
  ])
  const context = await contextFor(ctx, rule, opts, customer, firstOrder)
  const outcome = evaluateDiscount(dc, rule, context)
  if (!outcome.ok) return { ok: false, reason: toCodeRejection(outcome.reason) }
  return { ok: true, outcome }
}

/**
 * The discount in force on a cart right now: the shopper's code when it is still valid,
 * plus the automatic discounts it combines with (Shopify's Combinations), or the best
 * automatic offers alone. Several merge into one outcome (see `combineDiscounts`). Returns
 * the code rejection too so the UI can drop a code that stopped working.
 */
export async function resolveCartDiscount(
  ctx: StoreContext,
  cartId: string,
  code: string | null | undefined,
  opts: DiscountShopper = {},
): Promise<{
  outcome: ResolvedDiscount | null
  codeRejected: CodeRejection | null
  /** The quantity deals this cart could still reach a (higher) tier of (`tierNudges`). */
  nudges?: TierNudge[] | undefined
}> {
  const [codeRule, listed] = await Promise.all([
    code ? findDiscountByCode(ctx, code) : Promise.resolve(null),
    listAutomaticDiscounts(ctx),
  ])
  // A Quantity breaks deal under an A/B test prices this cart as its visitor's version.
  const automatic = await dealArmRules(ctx, cartId, listed)
  if (!codeRule && automatic.length === 0) {
    return { outcome: null, codeRejected: code ? 'invalid' : null }
  }
  const rules = codeRule ? [codeRule, ...automatic] : automatic
  const [dc, customer, firstOrder] = await Promise.all([
    loadDiscountCart(ctx, cartId),
    shopperFor(ctx.tx, opts.email, rules, opts.now),
    firstOrderFor(ctx.tx, opts, rules),
  ])
  // Per-customer caps need a usage count per rule; evaluate one at a time.
  const contexts = new Map<string, DiscountContext>()
  for (const rule of rules) {
    contexts.set(rule.id, await contextFor(ctx, rule, opts, customer, firstOrder))
  }
  const evaluate = (rule: DiscountRule) => evaluateDiscount(dc, rule, contexts.get(rule.id))

  let codeOutcome: ResolvedDiscount | null = null
  let codeRejected: CodeRejection | null = code && !codeRule ? 'invalid' : null
  if (codeRule) {
    const r = evaluate(codeRule)
    if (r.ok) codeOutcome = r
    else codeRejected = toCodeRejection(r.reason)
  }
  const autos = automatic.map(evaluate).filter((r): r is ResolvedDiscount => r.ok)
  const outcome = combineDiscounts(dc, codeOutcome, autos, contexts)
  const evaluated = automatic.filter(isTiered).map((d) => evaluate(d))
  return { outcome, codeRejected, nudges: tierNudges(dc, outcome, evaluated) }
}

/** Persist the code on the cart so it survives between cart, checkout and a refresh. */
export async function setCartDiscountCode(
  ctx: StoreContext,
  cartId: string,
  code: string | null,
): Promise<void> {
  await ctx.tx
    .update(cart)
    .set({ discountCode: code ? normaliseCode(code) : null })
    .where(eq(cart.id, cartId))
}
