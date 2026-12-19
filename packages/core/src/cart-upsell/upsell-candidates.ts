/** SOURCE OF TRUTH: the cart's suggestions in priority order, only what the shopper can add now — WHAT: where candidates come from (`candidateSources`) and the cards that pass (`buyableUpsells`): in stock or open for pre-order, sold in the shopper's market, and not refused beside what is in the cart / WHY: a suggestion whose Add fails is worse than none; reads saved rows only, the storefront never calls AI */
import { collectionProduct, product } from '@commerce/db'
import { and, asc, desc, eq, inArray, notInArray } from 'drizzle-orm'
import { mixedCartLines, mixedCartWith } from '../cart/cart-room'
import type { StoreContext } from '../context'
import { pickedRecommendationIdsFor } from '../discovery/recommendations'
import { unsoldInMarket } from '../markets/catalog-storefront'
import { fillBuyable, MAX_CHECKED } from './fill-buyable'
import { type ProductCard, productCards } from './product-cards'
import type { CartDrawerConfig } from './schemas'
import { approvedSuggestionIds, neverSuggestIds } from './suggestion-never'
import { ruleTargetCollections } from './suggestion-rules'

/** Cart products whose own picks are read. */
const PICKS_FOR = 4

type CandidateInput = {
  config: CartDrawerConfig
  cartProductIds: string[]
  /** The cart products' collections. */
  collectionIds: string[]
}

/**
 * Candidate ids, best source first, each read only when the ones before were not enough. Picked:
 * the merchant's list. Automatic: each cart product's complementary then related picks (Search &
 * discovery) and the approved "Suggestions picked by AI", then the suggestion rules' collections
 * (rules whose trigger collection holds a cart product, in rule order), then products from the
 * same collections; on an empty cart, the newest products. Products on the Never suggest list are
 * skipped everywhere but in the merchant's own picks.
 */
async function* candidateSources(
  ctx: StoreContext,
  { config, cartProductIds, collectionIds }: CandidateInput,
): AsyncGenerator<string[], void, undefined> {
  const u = config.upsells
  if (u.mode === 'manual') {
    yield u.productIds
    return
  }
  const first = cartProductIds.slice(0, PICKS_FOR)
  const picks: string[] = []
  for (const pid of first) {
    picks.push(...(await pickedRecommendationIdsFor(ctx.tx, pid, 'complementary')))
    picks.push(...(await pickedRecommendationIdsFor(ctx.tx, pid, 'related')))
  }
  const never = await neverSuggestIds(ctx.tx)
  const approved = await approvedSuggestionIds(ctx.tx, first)
  yield [...picks, ...approved.filter((id) => !never.has(id))]

  const left = [...new Set([...cartProductIds, ...never])]
  const inCollections = async (ids: string[]) => {
    const rows = await ctx.tx
      .selectDistinct({ id: collectionProduct.productId, position: collectionProduct.position })
      .from(collectionProduct)
      .where(
        and(
          inArray(collectionProduct.collectionId, ids),
          left.length ? notInArray(collectionProduct.productId, left) : undefined,
        ),
      )
      .orderBy(asc(collectionProduct.position))
      .limit(MAX_CHECKED)
    return rows.map((r) => r.id)
  }
  for (const cid of ruleTargetCollections(u.rules, collectionIds)) yield await inCollections([cid])
  if (collectionIds.length > 0) yield await inCollections(collectionIds)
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
      .limit(MAX_CHECKED)
    yield rows.map((r) => r.id)
  }
}

/**
 * Marks a variant not buyable when the mixed-cart rule would refuse it in this cart (a campaign
 * that keeps its pre-orders apart, #143). The cart is read only when the rule could say no.
 */
async function withoutBlocked(
  ctx: StoreContext,
  cartId: string | null,
  cartHasPreorder: boolean,
  cards: ProductCard[],
): Promise<ProductCard[]> {
  const mayBlock =
    cartHasPreorder ||
    cards.some((c) => [...c.buyByVariant.values()].some((s) => s.campaign?.mixedCart === 'block'))
  if (!cartId || !mayBlock) return cards
  const lines = await mixedCartLines(ctx, cartId)
  return cards.map((c) => ({
    ...c,
    variants: c.variants.map((v) => {
      const s = c.buyByVariant.get(v.id)
      if (!v.available || !s) return v
      const added = {
        variantId: v.id,
        preorder: s.linePreorder,
        giftCard: s.giftCard,
        campaign: s.campaign,
      }
      return mixedCartWith(lines, added).kind === 'blocked' ? { ...v, available: false } : v
    }),
  }))
}

/** The first `need` suggestions this shopper can add to this cart now, in priority order. */
export function buyableUpsells(
  ctx: StoreContext,
  input: CandidateInput & {
    /** The open cart, or null (an empty cart, the editor's sample). */
    cartId: string | null
    cartHasPreorder: boolean
    marketId: string | null
    /** Add-ons' variants (gift wrap, protection): offered as add-ons, never as a suggestion. */
    addonVariantIds: ReadonlySet<string>
    need: number
  },
): Promise<ProductCard[]> {
  const check = async (ids: string[]) => {
    const unsold = new Set(await unsoldInMarket(ctx.tx, input.marketId, ids))
    const cards = await productCards(
      ctx,
      ids.filter((id) => !unsold.has(id)),
      { preorder: true, marketId: input.marketId },
    )
    const offered = cards.filter((c) => !c.variants.some((v) => input.addonVariantIds.has(v.id)))
    const allowed = await withoutBlocked(ctx, input.cartId, input.cartHasPreorder, offered)
    return allowed.filter((c) => c.variants.some((v) => v.available))
  }
  const inCart = new Set(input.config.upsells.hideInCart ? input.cartProductIds : [])
  return fillBuyable(candidateSources(ctx, input), check, input.need, inCart)
}
