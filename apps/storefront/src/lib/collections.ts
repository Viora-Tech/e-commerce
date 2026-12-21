import 'server-only'
import type { CardProduct } from '@commerce/blocks'
import { collectionOrder, notSystemTest, soldInRequestCatalog } from '@commerce/core'
import { bestByHandle, handleCandidates } from '@commerce/core/catalog'
import type { CollectionSort } from '@commerce/core/collections'
import type { MediaVariants } from '@commerce/core/media-loader'
import { isLaunched } from '@commerce/core/preorder'
import type { StoreTx } from '@commerce/db'
import {
  collection,
  collectionProduct,
  media,
  product,
  productMedia,
  sellableStock,
  variant,
} from '@commerce/db'
import type { RichTextValue } from '@commerce/richtext'
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm'
import { cardPrices } from './card-prices'
import { cardSwatches } from './card-swatches'
import {
  CARD_PICTURES,
  campaignFor,
  cardPreorder,
  cardRatings,
  listCardProducts,
  preorderSwitchedOn,
  sellsNow,
  storefrontCampaigns,
} from './catalog'

export type CollectionDetail = {
  id: string
  handle: string
  title: string
  description: RichTextValue | string | null
  imageUrl: string | null
  /** The picture's sized copies in Files. */
  imageVariants?: MediaVariants
  seoTitle: string | null
  seoDescription: string | null
  sortOrder: CollectionSort
  templateSuffix: string | null
}

type CollectionCard = {
  handle: string
  title: string
  imageUrl: string | null
  imageVariants?: MediaVariants
  productCount: number
}

/** Untracked variants are always purchasable; mirrors `catalog.ts`. */
function availableFor(v: {
  onHand: number | null
  reserved: number | null
  trackInventory: boolean
}): number {
  if (!v.trackInventory) return 999
  return Math.max(0, (v.onHand ?? 0) - (v.reserved ?? 0))
}

export async function listCollections(tx: StoreTx): Promise<CollectionCard[]> {
  const rows = await tx
    .select({
      id: collection.id,
      handle: collection.handle,
      title: collection.title,
      imageUrl: media.url,
      imageVariants: sql<MediaVariants>`${media.variants}`,
    })
    .from(collection)
    .leftJoin(media, eq(media.id, collection.imageMediaId))
    .where(eq(collection.status, 'active'))
    .orderBy(asc(collection.title))
  if (rows.length === 0) return []
  const counts = await tx
    .select({ collectionId: collectionProduct.collectionId, n: sql<number>`count(*)` })
    .from(collectionProduct)
    .where(
      inArray(
        collectionProduct.collectionId,
        rows.map((r) => r.id),
      ),
    )
    .groupBy(collectionProduct.collectionId)
  return rows.map((r) => ({
    handle: r.handle,
    title: r.title,
    imageUrl: r.imageUrl,
    ...(r.imageVariants ? { imageVariants: r.imageVariants } : {}),
    productCount: Number(counts.find((c) => c.collectionId === r.id)?.n ?? 0),
  }))
}

/**
 * Shopify's built-in `all` collection: every active product. It has no row, so its `id` is
 * empty and callers browse without a collection. A store's own `all` collection wins. It sorts
 * A to Z by default, as Shopify's `/collections/all` does (#1048).
 */
const ALL_PRODUCTS: CollectionDetail = {
  id: '',
  handle: 'all',
  title: 'All products',
  description: null,
  imageUrl: null,
  seoTitle: null,
  seoDescription: null,
  sortOrder: 'title_asc',
  templateSuffix: null,
}

export async function getCollectionByHandle(
  tx: StoreTx,
  handle: string,
): Promise<CollectionDetail | null> {
  const tries = handleCandidates(handle)
  const rows = await tx
    .select()
    .from(collection)
    .where(and(inArray(collection.handle, tries), eq(collection.status, 'active')))
  const row = bestByHandle(rows, tries, (r) => r.handle)
  if (!row) return handle === 'all' ? ALL_PRODUCTS : null
  const [image] = row.imageMediaId
    ? await tx
        .select({ url: media.url, variants: sql<MediaVariants>`${media.variants}` })
        .from(media)
        .where(eq(media.id, row.imageMediaId))
    : []
  return {
    id: row.id,
    handle: row.handle,
    title: row.title,
    description: row.description as RichTextValue | string | null,
    imageUrl: image?.url ?? null,
    imageVariants: image?.variants ?? null,
    seoTitle: row.seoTitle,
    seoDescription: row.seoDescription,
    sortOrder: row.sortOrder,
    templateSuffix: row.templateSuffix,
  }
}

/** Sort keys the storefront honours; `manual` follows the merchant's own order. */
function orderFor(sort: CollectionSort) {
  if (sort === 'title_asc') return [asc(product.title)]
  if (sort === 'title_desc') return [desc(product.title)]
  if (sort === 'created_desc') return [desc(product.createdAt)]
  return collectionOrder
}

type CollectionProducts = { items: CardProduct[]; total: number }

/**
 * Products in a collection as cards. Price sorts are applied in memory over
 * the page's rows because the card price is the cheapest live variant, which
 * is computed after the join rather than stored on the product.
 */
async function listCollectionProducts(
  tx: StoreTx,
  collectionId: string,
  options: { sort: CollectionSort; page: number; perPage: number; pictures?: number | undefined },
): Promise<CollectionProducts> {
  const where = and(
    eq(collectionProduct.collectionId, collectionId),
    eq(product.status, 'active'),
    // Markets › Catalogs: a market's catalog lists only its products.
    soldInRequestCatalog(product.id),
  )
  const [countRow] = await tx
    .select({ total: sql<number>`count(*)` })
    .from(collectionProduct)
    .innerJoin(product, eq(product.id, collectionProduct.productId))
    .where(where)
  const total = Number(countRow?.total ?? 0)

  const rows = await tx
    .select({
      id: product.id,
      handle: product.handle,
      title: product.title,
      vendor: product.vendor,
      productType: product.productType,
      createdAt: product.createdAt,
      launchAt: product.launchAt,
      preorderEnabled: product.preorderEnabled,
      preorderShipDate: product.preorderShipDate,
      preorderShipsInDays: product.preorderShipsInDays,
      preorderLimit: product.preorderLimit,
      preorderButtonLabel: product.preorderButtonLabel,
      preorderPaymentMode: product.preorderPaymentMode,
      preorderDepositPaise: product.preorderDepositPaise,
      preorderDepositPercent: product.preorderDepositPercent,
      preorderOwn: product.preorderOwn,
      preorderCampaignId: product.preorderCampaignId,
    })
    .from(collectionProduct)
    .innerJoin(product, eq(product.id, collectionProduct.productId))
    .where(where)
    .orderBy(...orderFor(options.sort))
    .limit(options.perPage)
    .offset((options.page - 1) * options.perPage)
  if (rows.length === 0) return { items: [], total }

  const ids = rows.map((r) => r.id)
  const variants = await tx
    .select({
      id: variant.id,
      productId: variant.productId,
      pricePaise: variant.pricePaise,
      mrpPaise: variant.mrpPaise,
      onHand: sellableStock.onHand,
      reserved: sellableStock.reserved,
      trackInventory: variant.trackInventory,
      preorderOverride: variant.preorderOverride,
    })
    .from(variant)
    .leftJoin(sellableStock, eq(sellableStock.variantId, variant.id))
    .where(
      and(
        inArray(variant.productId, ids),
        isNull(variant.archivedAt),
        eq(variant.hiddenOnStore, false),
      ),
    )
  const images = await tx
    .select({
      productId: productMedia.productId,
      url: media.url,
      alt: media.alt,
      variants: media.variants,
      thumbhash: media.thumbhash,
      width: media.width,
    })
    .from(productMedia)
    .innerJoin(media, eq(media.id, productMedia.mediaId))
    .where(
      and(
        inArray(productMedia.productId, ids),
        sql`${productMedia.position} < ${options.pictures ?? CARD_PICTURES}`,
      ),
    )
    .orderBy(asc(productMedia.position))
  const ratings = await cardRatings(tx, ids)
  const swatches = await cardSwatches(tx, ids)
  const campaigns = await storefrontCampaigns(
    tx,
    rows.map((r) => r.preorderCampaignId),
  )

  const items = rows.map((p) => {
    const vs = variants.filter((v) => v.productId === p.id)
    const prices = cardPrices(vs, (v) => sellsNow(p, v, campaignFor(campaigns, p)))
    return {
      id: p.id,
      handle: p.handle,
      title: p.title,
      vendor: p.vendor,
      productType: p.productType,
      pricePaise: prices.pricePaise,
      mrpPaise: prices.mrpPaise,
      available: vs.reduce((n, v) => n + availableFor(v), 0),
      // Quick add needs no choice only when there is one priced variant to add.
      quickAddVariantId: vs.length === 1 && prices.pricePaise != null ? (vs[0]?.id ?? null) : null,
      variantPrices: prices.variantPrices,
      preorder: cardPreorder(p, vs, campaignFor(campaigns, p)),
      ...(isLaunched(p.launchAt) ? {} : { comingSoon: true }),
      ...(preorderSwitchedOn(p, campaignFor(campaigns, p)) ? { preorderOn: true } : {}),
      rating: ratings.get(p.id) ?? null,
      createdAt: p.createdAt?.toISOString() ?? null,
      swatches: swatches.get(p.id) ?? null,
      images: images
        .filter((i) => i.productId === p.id)
        .map((i) => ({
          url: i.url,
          alt: i.alt,
          variants: i.variants as Record<string, { avif: string; webp: string }> | null,
          thumbhash: i.thumbhash,
          width: i.width,
        })),
    }
  })

  // Products without a price yet (#913) sort last either way.
  const priceOf = (p: CardProduct, missing: number) => p.pricePaise ?? missing
  if (options.sort === 'price_asc') {
    items.sort((a, b) => priceOf(a, Infinity) - priceOf(b, Infinity))
  }
  if (options.sort === 'price_desc') {
    items.sort((a, b) => priceOf(b, -Infinity) - priceOf(a, -Infinity))
  }
  return { items, total }
}

/** Cards for a collection by handle, used by the Puck block. */
export async function collectionCards(
  tx: StoreTx,
  handle: string,
  limit: number,
  /** Pictures per product (two unless a card scrubs through more). */
  pictures?: number | undefined,
): Promise<CardProduct[]> {
  const found = await getCollectionByHandle(tx, handle)
  if (!found) return []
  if (!found.id) return listCardProducts(tx, limit, undefined, undefined, pictures)
  const { items } = await listCollectionProducts(tx, found.id, {
    sort: found.sortOrder,
    page: 1,
    perPage: limit,
    pictures,
  })
  return items
}

/**
 * The first few product titles of a collection in its saved order (every active product for
 * the built-in `all`), for the description written when the merchant left it empty.
 */
export async function collectionLeadTitles(
  tx: StoreTx,
  found: Pick<CollectionDetail, 'id' | 'sortOrder'>,
  limit: number,
): Promise<string[]> {
  const live = and(eq(product.status, 'active'), soldInRequestCatalog(product.id))
  const rows = found.id
    ? await tx
        .select({ title: product.title })
        .from(collectionProduct)
        .innerJoin(product, eq(product.id, collectionProduct.productId))
        .where(and(eq(collectionProduct.collectionId, found.id), live))
        .orderBy(...orderFor(found.sortOrder))
        .limit(limit)
    : await tx
        .select({ title: product.title })
        .from(product)
        // The payments wizard's ₹1 test product is never named.
        .where(and(live, notSystemTest))
        .orderBy(asc(product.title))
        .limit(limit)
  return rows.map((r) => r.title)
}
