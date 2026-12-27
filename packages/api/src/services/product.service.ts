import {
  bundleOf,
  DEFAULT_GST_RATE_PERCENT,
  goesLive,
  LOW_STOCK_THRESHOLD,
  listedPriceRange,
  noteProductEvent,
  noteProductsChanged,
  noteProductsPublished,
  notSystemTest,
  onHandleChange,
  type ProductMissingFilter,
  parseStoreTax,
  type StockFilter,
  storeLowStockThreshold,
  watchStockCrossings,
} from '@commerce/core'
import type { StoreTx } from '@commerce/db'
import {
  collection,
  inventoryLevel,
  media,
  primarySellingLevel,
  product,
  productMedia,
  productOption,
  productOptionValue,
  sellableStock,
  sellableStockForProducts,
  store,
  variant,
} from '@commerce/db'
import { ORPCError } from '@orpc/server'
import {
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  ilike,
  inArray,
  isNull,
  lt,
  ne,
  or,
  sql,
} from 'drizzle-orm'

// Services are the only code that runs queries. They receive a store-scoped tx.

export type ProductStatus = 'draft' | 'active' | 'archived'

type ProductListItem = {
  id: string
  handle: string
  title: string
  status: ProductStatus
  vendor: string | null
  productType: string | null
  imageUrl: string | null
  tags: string[]
  preorderEnabled: boolean
  launchAt: Date | null
  variantCount: number
  minPricePaise: number | null
  maxPricePaise: number | null
  available: number
}

type ProductStockFilter = StockFilter

type ProductListInput = {
  page: number
  perPage: number
  search?: string | undefined
  status?: ProductStatus | undefined
  vendor?: string | undefined
  productType?: string | undefined
  tag?: string | undefined
  stock?: ProductStockFilter | undefined
  missing?: ProductMissingFilter | undefined
  ids?: string[] | undefined
  vendors?: string[] | undefined
  productTypes?: string[] | undefined
  tags?: string[] | undefined
  collectionIds?: string[] | undefined
  priceMinPaise?: number | undefined
  priceMaxPaise?: number | undefined
  createdFrom?: string | undefined
  createdTo?: string | undefined
  /** Ids only: the export route reuses the current filter without paging. */
  idsOnly?: boolean | undefined
}

/** `lowThreshold` is the store's (`storeLowStockThreshold`), for the `low` stock filter. */
function listWhere(input: ProductListInput, lowThreshold: number) {
  return and(
    notSystemTest,
    input.search
      ? or(
          ilike(product.title, `%${input.search}%`),
          ilike(product.productType, `%${input.search}%`),
          ilike(product.vendor, `%${input.search}%`),
          // A store address (`/products/<handle>`), e.g. the theme editor following its canvas.
          ilike(product.handle, `%${input.search}%`),
          sql`exists (
            select 1 from variant v
            where v.product_id = ${product.id} and v.archived_at is null
              and (v.sku ilike ${`%${input.search}%`} or v.barcode ilike ${`%${input.search}%`})
          )`,
        )
      : undefined,
    input.ids ? inArray(product.id, input.ids) : undefined,
    input.status ? eq(product.status, input.status) : undefined,
    input.vendor ? eq(product.vendor, input.vendor) : undefined,
    input.productType ? eq(product.productType, input.productType) : undefined,
    input.tag ? sql`${input.tag} = ANY(${product.tags})` : undefined,
    input.vendors?.length ? inArray(product.vendor, input.vendors) : undefined,
    input.productTypes?.length ? inArray(product.productType, input.productTypes) : undefined,
    input.tags?.length ? sql`${product.tags} && ${sql.param(input.tags)}::text[]` : undefined,
    input.collectionIds?.length
      ? sql`exists (
          select 1 from collection_product cp
          where cp.product_id = ${product.id}
            and cp.collection_id = any(${sql.param(input.collectionIds)}::uuid[])
        )`
      : undefined,
    input.priceMinPaise !== undefined || input.priceMaxPaise !== undefined
      ? sql`exists (
          select 1 from variant v
          where v.product_id = ${product.id} and v.archived_at is null
            and v.price_paise >= ${input.priceMinPaise ?? 0}
            and v.price_paise <= ${input.priceMaxPaise ?? 2_147_483_647}
        )`
      : undefined,
    input.createdFrom ? gte(product.createdAt, new Date(input.createdFrom)) : undefined,
    input.createdTo ? lt(product.createdAt, new Date(input.createdTo)) : undefined,
    input.missing === 'weight'
      ? sql`${product.isGiftCard} = false and exists (
          select 1 from variant v
          where v.product_id = ${product.id} and v.archived_at is null
            and coalesce(v.weight_grams, 0) = 0
        )`
      : undefined,
    // No box chosen (Settings › Shipping boxes): booking falls back to the default box.
    input.missing === 'box'
      ? sql`${product.isGiftCard} = false and exists (
          select 1 from variant v
          where v.product_id = ${product.id} and v.archived_at is null
            and v.box_preset_id is null
        )`
      : undefined,
    input.missing === 'image'
      ? sql`not exists (select 1 from product_media pm where pm.product_id = ${product.id})`
      : undefined,
    // A variant shoppers can see at ₹0 (#934): Store health's "priced at ₹0" check.
    input.missing === 'price'
      ? sql`${product.isGiftCard} = false and exists (
          select 1 from variant v
          where v.product_id = ${product.id} and v.archived_at is null
            and v.hidden_on_store = false and v.price_paise = 0
        )`
      : undefined,
    input.stock
      ? sql`(
          select coalesce(sum(greatest(0, il.on_hand - il.reserved)), 0)
          from variant v left join inventory_level il on il.variant_id = v.id and il.fulfils_online
          where v.product_id = ${product.id} and v.archived_at is null
        ) ${
          input.stock === 'out'
            ? sql`= 0`
            : input.stock === 'low'
              ? sql`> 0 and (
                  select coalesce(sum(greatest(0, il.on_hand - il.reserved)), 0)
                  from variant v left join inventory_level il on il.variant_id = v.id and il.fulfils_online
                  where v.product_id = ${product.id} and v.archived_at is null
                ) <= ${lowThreshold}`
              : sql`> 0`
        }`
      : undefined,
  )
}

/** Every product id matching the current filter, for export and select-all. */
export async function listProductIds(tx: StoreTx, input: ProductListInput): Promise<string[]> {
  const rows = await tx
    .select({ id: product.id })
    .from(product)
    .where(listWhere(input, await storeLowStockThreshold(tx)))
    .orderBy(desc(product.createdAt))
  return rows.map((r) => r.id)
}

export async function listProducts(
  tx: StoreTx,
  input: ProductListInput,
): Promise<{ items: ProductListItem[]; total: number }> {
  const where = listWhere(input, await storeLowStockThreshold(tx))
  const [countRow] = await tx.select({ total: count() }).from(product).where(where)
  const total = countRow?.total ?? 0
  // Only the columns a row shows: not the description, SEO text and the rest of each product.
  const rows = await tx
    .select({
      id: product.id,
      handle: product.handle,
      title: product.title,
      status: product.status,
      vendor: product.vendor,
      productType: product.productType,
      tags: product.tags,
      preorderEnabled: product.preorderEnabled,
      launchAt: product.launchAt,
    })
    .from(product)
    .where(where)
    .orderBy(desc(product.createdAt))
    .limit(input.perPage)
    .offset((input.page - 1) * input.perPage)
  if (rows.length === 0) return { items: [], total }
  const ids = rows.map((r) => r.id)

  // Selling stock for this page's variants only, not every stock row in the store.
  const stock = sellableStockForProducts(ids)
  const variants = await tx
    .select({
      productId: variant.productId,
      pricePaise: variant.pricePaise,
      hiddenOnStore: variant.hiddenOnStore,
      // Made from other items (0290): a bundle's stock is its components', counted there.
      stockSource: sql<boolean>`exists (select 1 from variant_component vc where vc.variant_id = ${variant.id})`,
      onHand: stock.onHand,
      reserved: stock.reserved,
    })
    .from(variant)
    .leftJoin(stock, eq(stock.variantId, variant.id))
    .where(and(inArray(variant.productId, ids), isNull(variant.archivedAt)))
  const images = await tx
    .select({ productId: productMedia.productId, url: media.url })
    .from(productMedia)
    .innerJoin(media, eq(media.id, productMedia.mediaId))
    .where(and(inArray(productMedia.productId, ids), sql`${productMedia.position} = 0`))

  return {
    total,
    items: rows.map((r) => {
      const vs = variants.filter((v) => v.productId === r.id)
      return {
        id: r.id,
        handle: r.handle,
        title: r.title,
        status: r.status,
        vendor: r.vendor,
        productType: r.productType,
        imageUrl: images.find((i) => i.productId === r.id)?.url ?? null,
        tags: r.tags,
        preorderEnabled: r.preorderEnabled,
        launchAt: r.launchAt,
        variantCount: vs.length,
        minPricePaise: listedPriceRange(vs)?.min ?? null,
        maxPricePaise: listedPriceRange(vs)?.max ?? null,
        // Not clamped: below zero is oversold (pre-orders owed), which the merchant must see (#53).
        // Shared-stock packs only mirror their source's pieces, so they are not counted twice.
        available: vs
          .filter((v) => !v.stockSource)
          .reduce((n, v) => n + (v.onHand ?? 0) - (v.reserved ?? 0), 0),
      }
    }),
  }
}

/** Distinct vendors, types and tags already used in the store, for autocomplete. */
/** Most option names (and values per name) offered as suggestions on the product page. */
const OPTION_FACETS_MAX = 50

/**
 * Values already in use across the store, offered as suggestions on the product page, plus the
 * store's GST defaults so the pricing card can show what the customer pays.
 */
export async function productFacets(tx: StoreTx, storeId: string) {
  // Distinct values come back from Postgres, not one row per product (and per tag).
  const [vendorRows, typeRows, tagRows, optionRows, collections, [storeRow]] = await Promise.all([
    tx.selectDistinct({ v: product.vendor }).from(product).where(notSystemTest),
    tx.selectDistinct({ v: product.productType }).from(product).where(notSystemTest),
    tx
      .selectDistinct({ v: sql<string | null>`unnest(${product.tags})` })
      .from(product)
      .where(notSystemTest),
    // Distinct rows: a store's products mostly repeat the same sizes and colours, and
    // `optionFacets` keeps the first of each anyway.
    tx
      .selectDistinct({
        name: productOption.name,
        value: productOptionValue.value,
        position: productOptionValue.position,
      })
      .from(productOptionValue)
      .innerJoin(productOption, eq(productOption.id, productOptionValue.optionId))
      .orderBy(asc(productOption.name), asc(productOptionValue.position)),
    tx
      .select({ id: collection.id, title: collection.title })
      .from(collection)
      .orderBy(asc(collection.title)),
    tx
      .select({
        gstRatePercent: store.gstRatePercent,
        apps: store.apps,
        lowStockThreshold: store.lowStockThreshold,
      })
      .from(store)
      .where(eq(store.id, storeId)),
  ])
  const uniq = (xs: (string | null)[]) =>
    [...new Set(xs.filter((x): x is string => Boolean(x)))].sort((a, b) => a.localeCompare(b))
  return {
    vendors: uniq(vendorRows.map((r) => r.v)),
    productTypes: uniq(typeRows.map((r) => r.v)),
    tags: uniq(tagRows.map((r) => r.v)),
    options: optionFacets(optionRows),
    /** For the list's Collection filter. */
    collections,
    gst: {
      ratePercent: storeRow?.gstRatePercent ?? DEFAULT_GST_RATE_PERCENT,
      composition: storeRow ? parseStoreTax(storeRow.apps).composition : false,
    },
    /** Where "low stock" starts for this store, so the admin's chips match the list filters. */
    lowStockThreshold: storeRow?.lowStockThreshold ?? LOW_STOCK_THRESHOLD,
  }
}

/** Option names used across the store, merged case-insensitively, each with its distinct values. */
function optionFacets(rows: { name: string; value: string }[]) {
  const byName = new Map<string, { name: string; values: string[] }>()
  for (const { name, value } of rows) {
    const key = name.trim().toLowerCase()
    if (!key) continue
    const entry = byName.get(key) ?? { name: name.trim(), values: [] }
    byName.set(key, entry)
    const v = value.trim()
    const seen = entry.values.some((x) => x.toLowerCase() === v.toLowerCase())
    if (v && !seen && entry.values.length < OPTION_FACETS_MAX) entry.values.push(v)
  }
  return [...byName.values()].slice(0, OPTION_FACETS_MAX)
}

type ProductPatch = {
  title?: string | undefined
  handle?: string | undefined
  vendor?: string | null | undefined
  productType?: string | null | undefined
  status?: ProductStatus | undefined
  trackSerials?: boolean | undefined
}

/** A quick edit from the list. A new handle leaves a redirect behind (`onHandleChange`). */
export async function updateProduct(tx: StoreTx, storeId: string, id: string, patch: ProductPatch) {
  const set = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined))
  const [before] = await tx
    .select({ handle: product.handle, status: product.status })
    .from(product)
    .where(eq(product.id, id))
  // The quick edit takes the handle as typed (the full save picks a free one): a taken handle
  // is a clear answer, not the unique index's 500 with the failed SQL (#1913).
  if (patch.handle !== undefined && patch.handle !== before?.handle) {
    const [taken] = await tx
      .select({ id: product.id })
      .from(product)
      .where(
        and(eq(product.storeId, storeId), eq(product.handle, patch.handle), ne(product.id, id)),
      )
      .limit(1)
    if (taken) {
      throw new ORPCError('CONFLICT', { message: 'Another product already uses this handle.' })
    }
  }
  const [row] = await tx
    .update(product)
    .set({ ...set, updatedAt: new Date() })
    .where(eq(product.id, id))
    .returning()
  if (row) await onHandleChange(tx, storeId, 'product', before?.handle, row.handle)
  if (row) await noteProductsChanged(tx, [row.id], storeId)
  if (row) await noteProductEvent(tx, storeId, 'product.updated', [row.id])
  if (row && before && goesLive(before.status, row.status)) {
    await noteProductsPublished(tx, storeId, [row.id])
  }
  return row ?? null
}

type VariantPatch = {
  pricePaise?: number | undefined
  mrpPaise?: number | null | undefined
  sku?: string | null | undefined
  onHand?: number | undefined
  hiddenOnStore?: boolean | undefined
  requiresShipping?: boolean | undefined
}

export async function updateVariant(tx: StoreTx, id: string, patch: VariantPatch) {
  const { onHand, ...rest } = patch
  const variantPatch = Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined))
  if (Object.keys(variantPatch).length > 0) {
    await tx.update(variant).set(variantPatch).where(eq(variant.id, id))
  }
  // A bundle has no count of its own (made from other items, 0290).
  if (onHand !== undefined && !(await bundleOf(tx, id))) {
    /* "Stock" is what sells online, summed over the locations that ship online orders. The
       change lands on the primary selling row, so the total becomes what was typed. A count
       already oversold may rise towards zero; nothing falls below it. */
    const [current] = await tx
      .select({ onHand: sellableStock.onHand })
      .from(sellableStock)
      .where(eq(sellableStock.variantId, id))
    const delta = onHand - (current?.onHand ?? 0)
    if (delta !== 0) {
      const [owner] = await tx
        .select({ storeId: variant.storeId })
        .from(variant)
        .where(eq(variant.id, id))
      // Falling to low or out of stock is an Automations trigger (once per crossing).
      await watchStockCrossings(tx, owner?.storeId ?? '', [id], () =>
        tx
          .update(inventoryLevel)
          .set({
            onHand: sql`greatest(least(0, ${inventoryLevel.onHand}), ${inventoryLevel.onHand} + ${delta})`,
          })
          .where(and(eq(inventoryLevel.variantId, id), primarySellingLevel(id))),
      )
    }
  }
  const [row] = await tx.select().from(variant).where(eq(variant.id, id))
  // Price and SKU are in the search index; stock is read live, so it needs no catch-up.
  if (row && Object.keys(variantPatch).length > 0) {
    await noteProductsChanged(tx, [row.productId])
    await noteProductEvent(tx, row.storeId, 'product.updated', [row.productId])
  }
  return row ?? null
}

/** Handles already in the store, so the import preview can say create or update. */
export async function listProductHandles(tx: StoreTx): Promise<string[]> {
  const rows = await tx.select({ handle: product.handle }).from(product)
  return rows.map((r) => r.handle)
}
