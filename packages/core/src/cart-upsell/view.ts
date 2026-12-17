/** SOURCE OF TRUTH: the Cart drawer for a shopper's cart — WHAT: reads the cart (repriced), each product's variants for the inline switch, the discount in force through `resolveCartDiscount` (checkout's own), the reward tiers' stored discounts, the upsell products, and builds the drawer data / WHY: every amount the drawer shows is worked out here on the server, by the same code checkout uses */
import type {
  DrawerData,
  DrawerLine,
  DrawerUpsell,
  DrawerVariant,
} from '@commerce/blocks/cart-upsell'
import {
  collectionProduct,
  discount,
  product,
  sellableStockForProducts,
  variant,
} from '@commerce/db'
import { and, asc, desc, eq, inArray, notInArray } from 'drizzle-orm'
import { type CartView, getCart, productFirstImages } from '../cart/cart'
import type { StoreContext } from '../context'
import type { DiscountRule } from '../discounts/evaluate'
import { type DiscountShopper, resolveCartDiscount, withCollections } from '../discounts/resolve'
import { pickedRecommendationIdsFor } from '../discovery/recommendations'
import {
  buildDrawerData,
  chooseUpsells,
  configTierRules,
  discountLines,
  drawerAddons,
  upsellTriggered,
} from './drawer-data'
import { CART_UPSELL_MANAGER } from './rewards'
import type { CartDrawerConfig } from './schemas'
import { sectionOn } from './schemas'
import { approvedSuggestionIds, neverSuggestIds } from './suggestion-never'
import { orderRuleCandidates, ruleTargetCollections } from './suggestion-rules'

/** Most candidates read before `chooseUpsells` trims them to the merchant's limit. */
const MAX_CANDIDATES = 12

export type ProductCard = DrawerUpsell & { mrpByVariant: Map<string, number | null> }

/** Products with their buyable variants, first image and compare-at prices, in the ids' order. */
export async function productCards(ctx: StoreContext, ids: string[]): Promise<ProductCard[]> {
  const unique = [...new Set(ids)]
  if (unique.length === 0) return []
  const stock = sellableStockForProducts(unique)
  const rows = await ctx.tx
    .select({
      productId: product.id,
      handle: product.handle,
      title: product.title,
      status: product.status,
      variantId: variant.id,
      variantTitle: variant.title,
      pricePaise: variant.pricePaise,
      mrpPaise: variant.mrpPaise,
      track: variant.trackInventory,
      onHand: stock.onHand,
      reserved: stock.reserved,
    })
    .from(product)
    .innerJoin(variant, eq(variant.productId, product.id))
    .leftJoin(stock, eq(stock.variantId, variant.id))
    .where(and(inArray(product.id, unique), eq(variant.hiddenOnStore, false)))
    .orderBy(asc(variant.position))
  const images = await productFirstImages(ctx, unique)
  const byId = new Map<string, ProductCard>()
  for (const r of rows) {
    if (r.status !== 'active' || r.pricePaise === null) continue
    const card =
      byId.get(r.productId) ??
      ({
        productId: r.productId,
        handle: r.handle,
        title: r.title,
        imageUrl: images.get(r.productId) ?? null,
        compareAtPaise: null,
        variants: [] as DrawerVariant[],
        mrpByVariant: new Map<string, number | null>(),
      } satisfies ProductCard)
    const free = (r.onHand ?? 0) - (r.reserved ?? 0)
    const v: DrawerVariant = {
      id: r.variantId,
      title: r.variantTitle,
      pricePaise: r.pricePaise,
      available: !r.track || free > 0,
    }
    card.variants.push(v)
    card.mrpByVariant.set(r.variantId, r.mrpPaise)
    if (card.compareAtPaise === null && r.mrpPaise && r.mrpPaise > r.pricePaise) {
      card.compareAtPaise = r.mrpPaise
    }
    byId.set(r.productId, card)
  }
  return unique.flatMap((id) => {
    const c = byId.get(id)
    return c ? [c] : []
  })
}

/**
 * Upsell candidates in priority order. Picked: the merchant's list. Automatic: each cart
 * product's complementary then related picks (Search & discovery), then the approved
 * "Suggestions picked by AI", then the suggestion rules' collections (rules whose trigger
 * collection holds a cart product, in rule order), then products from the same collections; on
 * an empty cart, the newest products. Products on the Never suggest list are skipped everywhere
 * but in the merchant's own picks. Reads saved rows only: the storefront never calls AI.
 */
async function upsellCandidates(
  ctx: StoreContext,
  config: CartDrawerConfig,
  cartProductIds: string[],
  collectionIds: string[],
): Promise<string[]> {
  const u = config.upsells
  if (u.mode === 'manual') return u.productIds
  const ids: string[] = []
  for (const pid of cartProductIds.slice(0, 4)) {
    ids.push(...(await pickedRecommendationIdsFor(ctx.tx, pid, 'complementary')))
    ids.push(...(await pickedRecommendationIdsFor(ctx.tx, pid, 'related')))
  }
  const [never, approved] = await Promise.all([
    neverSuggestIds(ctx.tx),
    approvedSuggestionIds(ctx.tx, cartProductIds.slice(0, 4)),
  ])
  ids.push(...approved.filter((id) => !never.has(id)))
  ids.push(...(await ruleCandidates(ctx, u.rules, cartProductIds, collectionIds, ids, never)))
  if (ids.length < MAX_CANDIDATES && collectionIds.length > 0) {
    const rows = await ctx.tx
      .selectDistinct({ id: collectionProduct.productId, position: collectionProduct.position })
      .from(collectionProduct)
      .where(
        and(
          inArray(collectionProduct.collectionId, collectionIds),
          cartProductIds.length
            ? notInArray(collectionProduct.productId, cartProductIds)
            : undefined,
          never.size ? notInArray(collectionProduct.productId, [...never]) : undefined,
        ),
      )
      .orderBy(asc(collectionProduct.position))
      .limit(MAX_CANDIDATES * 2)
    ids.push(...rows.map((r) => r.id))
  }
  if (cartProductIds.length === 0) {
    const rows = await ctx.tx
      .select({ id: product.id })
      .from(product)
      .where(
        and(
          eq(product.status, 'active'),
          never.size ? notInArray(product.id, [...never]) : undefined,
        ),
      )
      .orderBy(desc(product.createdAt))
      .limit(MAX_CANDIDATES)
    ids.push(...rows.map((r) => r.id))
  }
  return [...new Set(ids)].slice(0, MAX_CANDIDATES * 2)
}

/**
 * Products from the suggestion rules that fire for the cart's collections, collection by
 * collection in rule order, never a cart product, one already picked or one on the Never
 * suggest list; at most enough to bring
 * the candidates to `MAX_CANDIDATES`. Reads one target collection at a time and stops when full.
 */
async function ruleCandidates(
  ctx: StoreContext,
  rules: CartDrawerConfig['upsells']['rules'],
  cartProductIds: string[],
  collectionIds: string[],
  picked: string[],
  never: ReadonlySet<string>,
): Promise<string[]> {
  const need = MAX_CANDIDATES - new Set(picked).size
  const targets = ruleTargetCollections(rules, collectionIds)
  if (need <= 0 || targets.length === 0) return []
  const exclude = new Set([...cartProductIds, ...picked, ...never])
  const byCollection = new Map<string, string[]>()
  for (const cid of targets) {
    if (orderRuleCandidates(targets, byCollection, exclude, need).length >= need) break
    const rows = await ctx.tx
      .select({ id: collectionProduct.productId })
      .from(collectionProduct)
      .where(
        and(
          eq(collectionProduct.collectionId, cid),
          cartProductIds.length
            ? notInArray(collectionProduct.productId, cartProductIds)
            : undefined,
          never.size ? notInArray(collectionProduct.productId, [...never]) : undefined,
        ),
      )
      .orderBy(asc(collectionProduct.position))
      .limit(MAX_CANDIDATES * 2)
    byCollection.set(
      cid,
      rows.map((r) => r.id),
    )
  }
  return orderRuleCandidates(targets, byCollection, exclude, need)
}

/** The reward tiers' stored discounts, by tier id (only rows the app owns). */
async function tierRules(
  ctx: StoreContext,
  config: CartDrawerConfig,
): Promise<Map<string, DiscountRule>> {
  const ids = config.rewards.tiers.flatMap((t) => (t.discountId ? [t.discountId] : []))
  if (ids.length === 0) return new Map()
  const rows = await ctx.tx
    .select()
    .from(discount)
    .where(and(inArray(discount.id, ids), eq(discount.managedBy, CART_UPSELL_MANAGER)))
  const byId = new Map(rows.map((r) => [r.id, r as DiscountRule]))
  const out = new Map<string, DiscountRule>()
  for (const t of config.rewards.tiers) {
    const rule = t.discountId ? byId.get(t.discountId) : undefined
    if (rule) out.set(t.id, rule)
  }
  return out
}

/**
 * The drawer for this cart (an empty drawer without one). `draft`: the preview link's draft,
 * whose bar is drawn from its own tiers (display only; its discounts exist only after Publish,
 * so the prices and checkout are unchanged). `sample`: the theme editor's made-up cart, drawn in
 * place of the shopper's; it is no stored cart, so no discount is looked up for it.
 */
export async function cartUpsellView(
  ctx: StoreContext,
  config: CartDrawerConfig,
  cartId: string | null,
  shopper: DiscountShopper = {},
  draft = false,
  sample: CartView | null = null,
): Promise<DrawerData> {
  const cart = sample ?? (cartId ? await getCart(ctx, cartId) : null)
  const open = cart?.status === 'open' ? cart : null
  const productIds = [...new Set((open?.lines ?? []).map((l) => l.productId ?? ''))].filter(Boolean)
  const withCols = await withCollections(
    ctx,
    (open?.lines ?? []).map((l) => ({
      productId: l.productId ?? '',
      variantId: l.variantId,
      quantity: l.quantity,
      unitPricePaise: l.unitPricePaise,
    })),
  )
  const collections = new Map(withCols.lines.map((l) => [l.productId, l.collectionIds ?? []]))
  const [cards, resolved, rules] = await Promise.all([
    productCards(ctx, productIds),
    open && !sample
      ? resolveCartDiscount(ctx, open.id, open.discountCode, shopper)
      : Promise.resolve({ outcome: null, codeRejected: null }),
    draft ? configTierRules(config) : tierRules(ctx, config),
  ])
  const cardOf = new Map(cards.map((c) => [c.productId, c]))
  const lines: DrawerLine[] = (open?.lines ?? []).map((l) => {
    const card = cardOf.get(l.productId ?? '')
    const mrp = card?.mrpByVariant.get(l.variantId) ?? null
    return {
      id: l.id,
      variantId: l.variantId,
      productId: l.productId ?? '',
      handle: l.productHandle,
      title: l.productTitle,
      variantTitle: l.variantTitle === 'Default' ? null : l.variantTitle,
      imageUrl: l.imageUrl,
      quantity: l.quantity,
      unitPricePaise: l.unitPricePaise,
      linePaise: l.linePaise,
      compareAtPaise: mrp !== null && mrp > l.unitPricePaise ? mrp : null,
      available: Number.isFinite(l.available) ? l.available : 999,
      // A pre-order or gift card line keeps its variant: switching would change its rules.
      variants: l.preorder || l.giftCard ? [] : (card?.variants ?? []),
    }
  })
  const dl = discountLines(lines, collections)
  const empty = lines.length === 0
  const wantUpsells = empty
    ? sectionOn(config, 'recommendations')
    : sectionOn(config, 'upsells') && upsellTriggered(config.upsells, dl)
  const candidateIds = wantUpsells
    ? await upsellCandidates(ctx, config, productIds, [
        ...new Set([...collections.values()].flat()),
      ])
    : []
  const addonIds = sectionOn(config, 'addons') ? config.addons.map((a) => a.productId) : []
  const addonVariants = new Set(config.addons.map((a) => a.variantId))
  const fetched = await productCards(ctx, [...candidateIds, ...addonIds])
  const addonCards = fetched.filter((c) => addonIds.includes(c.productId))
  // An add-on (gift wrap, protection) is offered as an add-on, never as an upsell card.
  const candidates = fetched.filter(
    (c) => candidateIds.includes(c.productId) && !c.variants.some((v) => addonVariants.has(v.id)),
  )
  // The empty cart's automatic picks: send the whole pool and let each open show a random
  // `limit` of it (`pickShownUpsells`); otherwise the merchant's limit, in priority order.
  const pool = empty && config.upsells.mode === 'auto'
  const upsells: DrawerUpsell[] = chooseUpsells(
    candidates,
    new Set(productIds),
    pool ? { ...config.upsells, limit: MAX_CANDIDATES } : config.upsells,
  ).map((u) => ({
    productId: u.productId,
    handle: u.handle,
    title: u.title,
    imageUrl: u.imageUrl,
    compareAtPaise: u.compareAtPaise,
    variants: u.variants,
  }))
  const data = buildDrawerData({
    config,
    lines,
    upsells,
    pickCount: pool && upsells.length > config.upsells.limit ? config.upsells.limit : undefined,
    tierRules: rules,
    outcome: resolved.outcome,
    code:
      resolved.outcome?.parts?.find((p) => p.discount.code)?.discount.code ??
      resolved.outcome?.discount.code ??
      null,
    codeRejected: resolved.codeRejected !== null,
    addons: drawerAddons(config, addonCards, lines),
    collections,
    now: shopper.now,
    draft,
  })
  return sample ? { ...data, sample: true } : data
}

/**
 * Products for the editor's preview and pickers: the ones asked for, or the newest few with a
 * price, each with its variants and compare-at price.
 */
export async function cartPreviewProducts(
  ctx: StoreContext,
  ids: string[] = [],
): Promise<DrawerUpsell[]> {
  const wanted =
    ids.length > 0
      ? ids
      : (
          await ctx.tx
            .select({ id: product.id })
            .from(product)
            .where(eq(product.status, 'active'))
            .orderBy(desc(product.createdAt))
            .limit(MAX_CANDIDATES)
        ).map((r) => r.id)
  return (await productCards(ctx, wanted)).map((u) => ({
    productId: u.productId,
    handle: u.handle,
    title: u.title,
    imageUrl: u.imageUrl,
    compareAtPaise: u.compareAtPaise,
    variants: u.variants,
  }))
}
