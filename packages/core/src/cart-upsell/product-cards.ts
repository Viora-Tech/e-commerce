/** SOURCE OF TRUTH: the Cart drawer app's product cards — WHAT: products with their variants, first image and compare-at prices, each variant marked buyable or not by `cart/buyable.ts` (`productCards`) / WHY: the drawer's suggestions, add-ons, product page offers and the post-purchase offer draw the same cards; each says whether it can take a pre-order */
import type { DrawerUpsell, DrawerVariant } from '@commerce/blocks/cart-upsell'
import { product, sellableStockForProducts, store, variant } from '@commerce/db'
import { and, asc, eq, inArray, isNull } from 'drizzle-orm'
import { type BuyState, buyableColumns, buyStates } from '../cart/buyable'
import { productFirstImages } from '../cart/cart'
import type { StoreContext } from '../context'
import { campaignNoteSource } from '../preorder/campaigns'
import { preorderNoteText } from '../preorder/note'
import { resolveShipDate } from '../preorder/settings'
import { parsePreorderStoreSettings } from '../preorder/store-settings'

export type ProductCard = DrawerUpsell & {
  mrpByVariant: Map<string, number | null>
  /** How each variant that can be bought sells, pre-orders among them. */
  buyByVariant: Map<string, BuyState>
}

type CardOptions = {
  /** Offer pre-orders too, at the price and with the terms their cart line gets. Default off. */
  preorder?: boolean | undefined
  /** The shopper's market for campaign rules: null the primary one, undefined not known. */
  marketId?: string | null | undefined
}

/** The store's default pre-order note. */
async function storePreorderNote(ctx: StoreContext): Promise<string | null> {
  const [s] = await ctx.tx
    .select({ preorder: store.preorder })
    .from(store)
    .where(eq(store.id, ctx.storeId))
  return parsePreorderStoreSettings(s?.preorder).note
}

/** Products on sale with their variants, in the ids' order; `available`: can be bought now. */
export async function productCards(
  ctx: StoreContext,
  ids: string[],
  options: CardOptions = {},
): Promise<ProductCard[]> {
  const unique = [...new Set(ids)]
  if (unique.length === 0) return []
  const stock = sellableStockForProducts(unique)
  const rows = await ctx.tx
    .select({
      ...buyableColumns,
      productId: product.id,
      handle: product.handle,
      title: product.title,
      variantTitle: variant.title,
      mrpPaise: variant.mrpPaise,
      preorderNote: product.preorderNote,
      onHand: stock.onHand,
      reserved: stock.reserved,
    })
    .from(product)
    .innerJoin(variant, eq(variant.productId, product.id))
    .leftJoin(stock, eq(stock.variantId, variant.id))
    .where(
      and(
        inArray(product.id, unique),
        eq(product.status, 'active'),
        eq(variant.hiddenOnStore, false),
        isNull(variant.archivedAt),
      ),
    )
    .orderBy(asc(variant.position))
  const images = await productFirstImages(ctx, unique)
  const states = await buyStates(ctx.tx, rows, options.marketId)
  const storeNote =
    options.preorder && [...states.values()].some((s) => s.kind === 'preorder')
      ? await storePreorderNote(ctx)
      : null
  // The same words the cart puts on the line once it is added (`getCart`).
  const termsOf = (r: (typeof rows)[number], s: BuyState): DrawerVariant['preorder'] => {
    const shipDate = resolveShipDate(s.settings)
    return {
      shipDate: shipDate?.toISOString() ?? null,
      note: preorderNoteText({
        productNote: campaignNoteSource({
          productNote: r.preorderNote,
          own: r.preorderOwn,
          campaign: s.campaign,
          place: 'cart',
        }),
        storeNote,
        shipDate,
      }),
    }
  }
  const byId = new Map<string, ProductCard>()
  for (const r of rows) {
    if (r.pricePaise === null) continue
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
        buyByVariant: new Map<string, BuyState>(),
      } satisfies ProductCard)
    const state = states.get(r.variantId)
    const asPreorder = state?.kind === 'preorder' && options.preorder ? state : null
    card.variants.push({
      id: r.variantId,
      title: r.variantTitle,
      pricePaise: asPreorder?.pricePaise ?? r.pricePaise,
      available: state?.kind === 'stock' || asPreorder !== null,
      ...(asPreorder ? { preorder: termsOf(r, asPreorder) } : {}),
    })
    if (state) card.buyByVariant.set(r.variantId, state)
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

/** The card as the browser gets it, without the server's own maps. */
export const drawerUpsell = (c: ProductCard): DrawerUpsell => ({
  productId: c.productId,
  handle: c.handle,
  title: c.title,
  imageUrl: c.imageUrl,
  compareAtPaise: c.compareAtPaise,
  variants: c.variants,
})
