/** SOURCE OF TRUTH: catalogProductPrices
 * WHAT:  Markets › Catalogs › one catalog's price table (audit #161, after Shopify): the products
 *        it includes (or leaves out), a page at a time, each with its variants' own prices.
 * WHY:   Fixed prices were typed through a variant picker with no view of what the catalog
 *        sells; the table shows every product and lets a price be set on its row.
 * WHERE: `catalogs.productPrices` (api), the catalog page's "Products and prices" card.
 */
import { catalog, media, product, productMedia, variant } from '@commerce/db'
import { and, asc, count, desc, eq, ilike, inArray, isNotNull, isNull, ne, sql } from 'drizzle-orm'
import { z } from 'zod'
import type { StoreContext } from '../context'
import { CatalogError, chosenProducts } from './catalogs'

export const CatalogProductPricesSchema = z.object({
  id: z.uuid(),
  /** The Included tab, or Excluded (products the catalog does not sell). */
  included: z.boolean().default(true),
  /** Shopify's tabs; overrides `included` when sent. All lists both, each row marked. */
  tab: z.enum(['included', 'excluded', 'all']).optional(),
  search: z.string().trim().max(200).optional(),
  /** Shopify's filters on the table: Product vendor, Product type, Tagged with. */
  vendor: z.string().trim().min(1).max(200).optional(),
  productType: z.string().trim().min(1).max(200).optional(),
  tag: z.string().trim().min(1).max(200).optional(),
  /** Shopify's sort: product title A–Z or Z–A. */
  sort: z.enum(['title-asc', 'title-desc']).default('title-asc'),
  page: z.number().int().min(1).default(1),
  perPage: z.number().int().min(1).max(50).default(20),
})
export type CatalogProductPricesInput = z.input<typeof CatalogProductPricesSchema>

export type CatalogProductPriceRow = {
  productId: string
  title: string
  imageUrl: string | null
  /** The catalog sells it (always true on the Included tab). */
  included: boolean
  variants: {
    variantId: string
    title: string
    sku: string | null
    pricePaise: number | null
    /** The store's compare-at price (MRP), for comparison. */
    mrpPaise: number | null
  }[]
}

/** The values the table's filters offer: vendors, types and tags of live products. */
export type CatalogProductFacets = { vendors: string[]; types: string[]; tags: string[] }

const FACET_LIMIT = 200

/** Vendors, product types and tags of the store's live products, A–Z, for the filter menus. */
async function productFacets(ctx: StoreContext): Promise<CatalogProductFacets> {
  const live = and(eq(product.status, 'active'), eq(product.isSystemTest, false))
  const [vendors, types, tags] = await Promise.all([
    ctx.tx
      .selectDistinct({ v: product.vendor })
      .from(product)
      .where(and(live, isNotNull(product.vendor), ne(product.vendor, '')))
      .orderBy(asc(product.vendor))
      .limit(FACET_LIMIT),
    ctx.tx
      .selectDistinct({ v: product.productType })
      .from(product)
      .where(and(live, isNotNull(product.productType), ne(product.productType, '')))
      .orderBy(asc(product.productType))
      .limit(FACET_LIMIT),
    ctx.tx
      .selectDistinct({ v: sql<string>`unnest(${product.tags})` })
      .from(product)
      .where(live)
      .orderBy(sql`1`)
      .limit(FACET_LIMIT),
  ])
  const list = (rows: { v: string | null }[]) => rows.flatMap((r) => (r.v ? [r.v] : []))
  return { vendors: list(vendors), types: list(types), tags: list(tags) }
}

/** One page of a catalog's included or excluded live products, A–Z, with their variants. */
export async function catalogProductPrices(
  ctx: StoreContext,
  raw: CatalogProductPricesInput,
): Promise<{ rows: CatalogProductPriceRow[]; total: number; facets: CatalogProductFacets }> {
  const input = CatalogProductPricesSchema.parse(raw)
  const [row] = await ctx.tx
    .select({ scope: catalog.scope })
    .from(catalog)
    .where(eq(catalog.id, input.id))
  if (!row) throw new CatalogError('CATALOG_NOT_FOUND', 'Catalog not found', ctx.storeId)
  const tab = input.tab ?? (input.included ? 'included' : 'excluded')
  // "All products" leaves nothing out; "Chosen" sells its products and its collections' products.
  const inCatalog =
    row.scope === 'all'
      ? sql<boolean>`true`
      : sql<boolean>`${product.id} in ${chosenProducts(input.id)}`
  const membership =
    tab === 'all'
      ? undefined
      : row.scope === 'all'
        ? tab === 'included'
          ? undefined
          : sql`false`
        : tab === 'included'
          ? sql`${product.id} in ${chosenProducts(input.id)}`
          : sql`${product.id} not in ${chosenProducts(input.id)}`
  const where = and(
    eq(product.status, 'active'),
    eq(product.isSystemTest, false),
    membership,
    input.search ? ilike(product.title, `%${input.search}%`) : undefined,
    input.vendor ? eq(product.vendor, input.vendor) : undefined,
    input.productType ? eq(product.productType, input.productType) : undefined,
    input.tag ? sql`${input.tag} = any(${product.tags})` : undefined,
  )
  const [[counted], facets] = await Promise.all([
    ctx.tx.select({ n: count() }).from(product).where(where),
    productFacets(ctx),
  ])
  const titleOrder = input.sort === 'title-desc' ? desc(product.title) : asc(product.title)
  const products = await ctx.tx
    .select({ productId: product.id, title: product.title, included: inCatalog })
    .from(product)
    .where(where)
    .orderBy(titleOrder, asc(product.id))
    .limit(input.perPage)
    .offset((input.page - 1) * input.perPage)
  const ids = products.map((p) => p.productId)
  if (ids.length === 0) return { rows: [], total: Number(counted?.n ?? 0), facets }
  const [variants, images] = await Promise.all([
    ctx.tx
      .select({
        productId: variant.productId,
        variantId: variant.id,
        title: variant.title,
        sku: variant.sku,
        pricePaise: variant.pricePaise,
        mrpPaise: variant.mrpPaise,
      })
      .from(variant)
      .where(and(inArray(variant.productId, ids), isNull(variant.archivedAt)))
      .orderBy(asc(variant.position)),
    ctx.tx
      .select({ productId: productMedia.productId, url: media.url })
      .from(productMedia)
      .innerJoin(media, eq(media.id, productMedia.mediaId))
      .where(and(inArray(productMedia.productId, ids), eq(productMedia.position, 0))),
  ])
  return {
    total: Number(counted?.n ?? 0),
    facets,
    rows: products.map((p) => ({
      ...p,
      included: Boolean(p.included),
      imageUrl: images.find((i) => i.productId === p.productId)?.url ?? null,
      variants: variants
        .filter((v) => v.productId === p.productId)
        .map(({ productId: _p, ...v }) => v),
    })),
  }
}
