/** SOURCE OF TRUTH: catalogPriceExport, matchCatalogPriceCsv, CATALOG_CSV_HEADERS
 * WHAT:  Markets › Catalogs › Export and Import, after Shopify's catalog CSV: one row per
 *        variant (Handle, Title, Variant title, Variant SKU, Included, Price, Compare-at price,
 *        Currency). Export lists every live product's variants with the catalog's fixed prices;
 *        Import reads a file back and matches each row to a variant by SKU, else by handle and
 *        variant title, so the admin can put its prices in the form before saving.
 * WHY:   A merchant pricing a few hundred variants for a market does it in a spreadsheet.
 *        Import never writes: the prices go through the same Save as typed ones.
 * WHERE: `catalogs.exportPrices`, `catalogs.matchPriceCsv` (api), the catalog page's Products card.
 */
import { catalog, catalogPrice, product, variant } from '@commerce/db'
import { minorDigits } from '@commerce/money'
import { and, asc, eq, isNull, sql } from 'drizzle-orm'
import { z } from 'zod'
import { parseCsv } from '../catalog/import-csv'
import type { StoreContext } from '../context'
import { CatalogError, chosenProducts } from './catalogs'

/** The file's columns, in order (Shopify's names where it has one). */
export const CATALOG_CSV_HEADERS = [
  'Handle',
  'Title',
  'Variant title',
  'Variant SKU',
  'Included',
  'Price',
  'Compare-at price',
  'Currency',
] as const

/** Most rows one file may hold: a catalog names at most 5,000 fixed prices. */
const MAX_ROWS = 5000

export const CatalogPriceExportSchema = z.object({ id: z.uuid() })

export type CatalogPriceExportRow = {
  handle: string
  title: string
  variantTitle: string
  sku: string | null
  included: boolean
  /** The fixed price and its compare-at price in `currency` minor units; null: none. */
  amountMinor: number | null
  compareAtMinor: number | null
  currency: string | null
}

/** Every live product's variants, A–Z, with whether the catalog sells it and its fixed prices. */
export async function catalogPriceExport(
  ctx: StoreContext,
  id: string,
): Promise<CatalogPriceExportRow[]> {
  const [row] = await ctx.tx
    .select({ scope: catalog.scope })
    .from(catalog)
    .where(eq(catalog.id, id))
  if (!row) throw new CatalogError('CATALOG_NOT_FOUND', 'Catalog not found', ctx.storeId)
  const included =
    row.scope === 'all' ? sql<boolean>`true` : sql<boolean>`${product.id} in ${chosenProducts(id)}`
  const rows = await ctx.tx
    .select({
      handle: product.handle,
      title: product.title,
      variantTitle: variant.title,
      sku: variant.sku,
      included,
      amountMinor: catalogPrice.amountMinor,
      compareAtMinor: catalogPrice.compareAtMinor,
      currency: catalogPrice.currency,
    })
    .from(variant)
    .innerJoin(product, eq(product.id, variant.productId))
    .leftJoin(
      catalogPrice,
      and(eq(catalogPrice.variantId, variant.id), eq(catalogPrice.catalogId, id)),
    )
    .where(
      and(
        eq(product.status, 'active'),
        eq(product.isSystemTest, false),
        isNull(variant.archivedAt),
      ),
    )
    .orderBy(asc(product.title), asc(product.id), asc(variant.position))
    .limit(MAX_ROWS * 4)
  return rows.map((r) => ({ ...r, included: Boolean(r.included) }))
}

export const CatalogPriceCsvSchema = z.object({
  id: z.uuid(),
  /** The file's text (about 1 MB at most). */
  csv: z.string().max(2_000_000),
  /** The market currency the form sets prices in. */
  currency: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{3}$/),
})
export type CatalogPriceCsvInput = z.input<typeof CatalogPriceCsvSchema>

export type CatalogCsvPrice = {
  variantId: string
  /** "Product · Variant" for the form's row. */
  label: string
  amountMinor: number
  compareAtMinor: number | null
}

export type CatalogCsvResult = {
  prices: CatalogCsvPrice[]
  /** Variants whose Price cell was empty: their fixed price goes. */
  cleared: string[]
  problems: { line: number; message: string }[]
}

/** A typed amount in minor units: null for blank, NaN when it is not a number above zero. */
function minorOf(text: string | undefined, digits: number): number | null {
  const t = (text ?? '').replace(/[^\d.-]/g, '')
  if (!t) return null
  const n = Number(t)
  return Number.isFinite(n) && n > 0 ? Math.round(n * 10 ** digits) : Number.NaN
}

/**
 * Matches a catalog CSV's rows to variants: by Variant SKU when it names one variant, else by
 * Handle and Variant title (Handle alone for a product with one variant). Reads only.
 */
export async function matchCatalogPriceCsv(
  ctx: StoreContext,
  raw: CatalogPriceCsvInput,
): Promise<CatalogCsvResult> {
  const input = CatalogPriceCsvSchema.parse(raw)
  const [found] = await ctx.tx
    .select({ id: catalog.id })
    .from(catalog)
    .where(eq(catalog.id, input.id))
  if (!found) throw new CatalogError('CATALOG_NOT_FOUND', 'Catalog not found', ctx.storeId)
  const [head, ...body] = parseCsv(input.csv).filter((r) => r.some((c) => c.trim() !== ''))
  const out: CatalogCsvResult = { prices: [], cleared: [], problems: [] }
  if (!head) return { ...out, problems: [{ line: 1, message: 'The file is empty' }] }
  const col = (name: string) => head.findIndex((h) => h.trim().toLowerCase() === name.toLowerCase())
  const at = {
    handle: col('Handle'),
    variant: col('Variant title'),
    sku: col('Variant SKU'),
    price: col('Price'),
    compare: col('Compare-at price'),
  }
  if (at.price < 0 || (at.sku < 0 && at.handle < 0)) {
    return {
      ...out,
      problems: [
        { line: 1, message: 'The file needs a Price column and a Handle or Variant SKU column' },
      ],
    }
  }
  if (body.length > MAX_ROWS) {
    return { ...out, problems: [{ line: 1, message: `Import at most ${MAX_ROWS} rows at a time` }] }
  }
  const variants = await ctx.tx
    .select({
      id: variant.id,
      title: variant.title,
      sku: variant.sku,
      handle: product.handle,
      productTitle: product.title,
    })
    .from(variant)
    .innerJoin(product, eq(product.id, variant.productId))
    .where(and(eq(product.isSystemTest, false), isNull(variant.archivedAt)))
  const bySku = new Map<string, typeof variants>()
  const byHandle = new Map<string, typeof variants>()
  for (const v of variants) {
    if (v.sku) bySku.set(v.sku.toLowerCase(), [...(bySku.get(v.sku.toLowerCase()) ?? []), v])
    byHandle.set(v.handle.toLowerCase(), [...(byHandle.get(v.handle.toLowerCase()) ?? []), v])
  }
  const digits = minorDigits(input.currency)
  const seen = new Set<string>()
  body.forEach((cells, i) => {
    const line = i + 2
    const cell = (k: number) => (k < 0 ? '' : (cells[k] ?? '').trim())
    const skuHits = cell(at.sku) ? (bySku.get(cell(at.sku).toLowerCase()) ?? []) : []
    const handleHits = byHandle.get(cell(at.handle).toLowerCase()) ?? []
    const v =
      skuHits.length === 1
        ? skuHits[0]
        : handleHits.length === 1
          ? handleHits[0]
          : handleHits.find((h) => h.title.toLowerCase() === cell(at.variant).toLowerCase())
    if (!v) {
      out.problems.push({ line, message: 'No variant matches this row’s SKU or handle' })
      return
    }
    if (seen.has(v.id)) {
      out.problems.push({ line, message: 'This variant is on an earlier row too' })
      return
    }
    seen.add(v.id)
    const amount = minorOf(cell(at.price), digits)
    const compare = minorOf(cell(at.compare), digits)
    if (amount === null) {
      out.cleared.push(v.id)
      return
    }
    if (Number.isNaN(amount) || (compare !== null && Number.isNaN(compare))) {
      out.problems.push({ line, message: 'Type prices as numbers above zero' })
      return
    }
    if (compare !== null && compare <= amount) {
      out.problems.push({ line, message: 'A compare-at price must be higher than its price' })
      return
    }
    const label =
      v.title && v.title !== 'Default' ? `${v.productTitle} · ${v.title}` : v.productTitle
    out.prices.push({ variantId: v.id, label, amountMinor: amount, compareAtMinor: compare })
  })
  return out
}
