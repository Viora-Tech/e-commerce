/** SOURCE OF TRUTH: the Cart drawer for a shopper's cart — WHAT: reads the cart (repriced), each product's variants for the inline switch, the discount in force through `resolveCartDiscount` (checkout's own), the reward tiers' stored discounts, the upsell products, and builds the drawer data / WHY: every amount the drawer shows is worked out here on the server, by the same code checkout uses */
import type { DrawerData, DrawerLine, DrawerUpsell } from '@commerce/blocks/cart-upsell'
import { discount, product } from '@commerce/db'
import { and, desc, eq, inArray } from 'drizzle-orm'
import { type CartView, getCart } from '../cart/cart'
import type { StoreContext } from '../context'
import type { DiscountRule } from '../discounts/evaluate'
import { type DiscountShopper, resolveCartDiscount, withCollections } from '../discounts/resolve'
import { markGiftLines } from './auto-gift'
import { withAutoOffer } from './auto-upsell-offer'
import {
  buildDrawerData,
  chooseUpsells,
  configTierRules,
  discountLines,
  drawerAddons,
  upsellTriggered,
} from './drawer-data'
import { drawerUpsell, productCards } from './product-cards'
import { CART_UPSELL_MANAGER } from './rewards'
import type { CartDrawerConfig } from './schemas'
import { sectionOn } from './schemas'
import { buyableUpsells } from './upsell-candidates'
import { cartGap, gapFirst, gapPool } from './upsell-gap'

/** Products in the empty cart's automatic pool, and in the editor's preview. */
const POOL = 12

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
 * The cards the automatic picks' stored discount covers, marked with what it takes off (the
 * row's own method and value: what checkout charges). Unchanged without one in force.
 */
async function withAutoDiscount(
  ctx: StoreContext,
  config: CartDrawerConfig,
  upsells: DrawerUpsell[],
): Promise<DrawerUpsell[]> {
  const u = config.upsells
  if (u.mode !== 'auto' || !u.autoDiscount || !u.autoDiscountId || upsells.length === 0) {
    return upsells
  }
  const [row] = await ctx.tx
    .select({
      status: discount.status,
      method: discount.method,
      value: discount.value,
      bxgy: discount.bxgy,
    })
    .from(discount)
    .where(and(eq(discount.id, u.autoDiscountId), eq(discount.managedBy, CART_UPSELL_MANAGER)))
  if (row?.status !== 'active' || row.method === 'free_shipping') return upsells
  if (row.bxgy?.gets.appliesTo !== 'products') return upsells
  return withAutoOffer(
    upsells,
    { method: row.method, value: row.value },
    new Set(row.bxgy.gets.ids),
  )
}

/**
 * The drawer for this cart (an empty drawer without one). `draft`: the preview link's draft,
 * whose bar is drawn from its own tiers (display only; its discounts exist only after Publish,
 * so the prices and checkout are unchanged). `sample`: the theme editor's made-up cart, drawn in
 * place of the shopper's; it is no stored cart, so no discount is looked up for it.
 * `marketId`: the market the page is in, which decides what Add may put in the cart.
 */
export async function cartUpsellView(
  ctx: StoreContext,
  config: CartDrawerConfig,
  cartId: string | null,
  shopper: DiscountShopper = {},
  draft = false,
  sample: CartView | null = null,
  marketId: string | null = null,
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
  // The empty cart's automatic picks: send the whole pool and let each open show a random
  // `limit` of it (`pickShownUpsells`); otherwise the merchant's limit, in priority order.
  const pool = empty && config.upsells.mode === 'auto'
  // "Close the gap": more candidates are read, the ones near the gap go first, then the limit.
  const gap = wantUpsells ? cartGap(config, dl, rules, shopper.now) : null
  const limit = pool ? POOL : gap ? gapPool(config.upsells.limit) : config.upsells.limit
  const candidates = wantUpsells
    ? await buyableUpsells(ctx, {
        config,
        cartId: sample ? null : (open?.id ?? null),
        cartProductIds: productIds,
        cartHasPreorder: (open?.lines ?? []).some((l) => l.preorder),
        collectionIds: [...new Set([...collections.values()].flat())],
        marketId,
        addonVariantIds: new Set(config.addons.map((a) => a.variantId)),
        need: limit,
      })
    : []
  const addonCards = sectionOn(config, 'addons')
    ? await productCards(
        ctx,
        config.addons.map((a) => a.productId),
      )
    : []
  const chosen = chooseUpsells(candidates.map(drawerUpsell), new Set(productIds), {
    ...config.upsells,
    limit,
  })
  const ordered = gap ? gapFirst(chosen, gap.remainingPaise).slice(0, config.upsells.limit) : chosen
  const upsells = empty || draft ? ordered : await withAutoDiscount(ctx, config, ordered)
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
    upsellGap: gap,
  })
  const marked = markGiftLines(config, data)
  return sample ? { ...marked, sample: true } : marked
}

/**
 * Products for the editor's preview and pickers: the ones asked for, or the newest few with a
 * price, each with its variants and compare-at price; pre-orders as the drawer would offer them.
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
            .limit(POOL)
        ).map((r) => r.id)
  return (await productCards(ctx, wanted, { preorder: true })).map(drawerUpsell)
}
