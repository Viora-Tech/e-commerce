/** SOURCE OF TRUTH: listSerials, serialTotals, trackedVariants, exportSerials
 * WHAT:  Stock › Serial numbers: a page of units by tab, search and product with a count on each
 *        tab, the four totals, and each tracked product with its missing serials.
 * WHY:   MISSING_SERIALS = units on hand at every location − serials in stock, never below 0, worked
 *        out per variant: one product with spare serials never hides another's missing ones.
 * WHERE: api routers/serials.ts. Units: view.ts.
 */
import { address, customer, media, order, productMedia, serialUnit, variant } from '@commerce/db'
import { and, asc, desc, eq, type SQL, sql } from 'drizzle-orm'
import type { StoreContext } from '../context'
import { numberingSql, type SerialNumbering } from './numbering'
import { SERIAL_TABS, type SerialStatus, type SerialTab, serialKey } from './rules'
import { type SerialRow, type SerialViewer, serialRows, unitQuery } from './view'

export type SerialListFilter = {
  tab?: SerialTab | undefined
  /** A serial (any part of it), an order number, or a customer's name, email or phone. */
  search?: string | undefined
  productId?: string | undefined
  locationId?: string | undefined
  purchaseOrderId?: string | undefined
  sort?: 'newest' | 'oldest' | 'serial' | 'serial_desc' | undefined
  page?: number | undefined
  perPage?: number | undefined
}

const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`)

function searchSql(search: string, viewer: SerialViewer): SQL | undefined {
  const text = search.trim()
  const key = serialKey(text)
  if (!key) return undefined
  const parts = [sql`${serialUnit.serialKey} like ${`%${escapeLike(key)}%`}`]
  const number = /^#?(\d{1,9})$/.exec(text)?.[1]
  if (number) parts.push(sql`${order.number} = ${Number(number)}`)
  if (viewer.customers) {
    const like = `%${escapeLike(text)}%`
    parts.push(
      sql`${customer.name} ilike ${like}`,
      sql`${address.name} ilike ${like}`,
      sql`${order.email} ilike ${like}`,
    )
    const digits = text.replace(/\D/g, '')
    if (digits.length >= 6 && /^[\d\s+()-]+$/.test(text)) {
      parts.push(
        sql`regexp_replace(coalesce(${order.phone}, ${address.phone}, ''), '\\D', '', 'g') like ${`%${digits.slice(-10)}%`}`,
      )
    }
  }
  return sql`(${sql.join(parts, sql` or `)})`
}

const filterSql = (ctx: StoreContext, f: SerialListFilter, viewer: SerialViewer) =>
  and(
    eq(serialUnit.storeId, ctx.storeId),
    f.productId ? eq(variant.productId, f.productId) : undefined,
    f.locationId ? eq(serialUnit.locationId, f.locationId) : undefined,
    f.purchaseOrderId
      ? sql`${serialUnit.purchaseOrderLineId} in (select l.id from purchase_order_line l where l.purchase_order_id = ${f.purchaseOrderId})`
      : undefined,
    f.search ? searchSql(f.search, viewer) : undefined,
  )

const orderBy = (sort: SerialListFilter['sort']) =>
  sort === 'serial'
    ? [asc(serialUnit.serialKey), asc(serialUnit.id)]
    : sort === 'serial_desc'
      ? [desc(serialUnit.serialKey), desc(serialUnit.id)]
      : sort === 'oldest'
        ? [asc(serialUnit.createdAt), asc(serialUnit.id)]
        : [desc(serialUnit.createdAt), desc(serialUnit.id)]

/** A page of units, and how many of the same search and filters are on each tab. */
export async function listSerials(
  ctx: StoreContext,
  f: SerialListFilter,
  viewer: SerialViewer,
): Promise<{ rows: SerialRow[]; total: number; counts: Record<SerialTab, number> }> {
  const tab = f.tab ?? 'all'
  const perPage = f.perPage ?? 25
  const where = filterSql(ctx, f, viewer)
  const found = await unitQuery(ctx)
    .where(and(where, tab === 'all' ? undefined : eq(serialUnit.status, tab)))
    .orderBy(...orderBy(f.sort))
    .limit(perPage)
    .offset(((f.page ?? 1) - 1) * perPage)
  const tally = await ctx.tx
    .select({ status: serialUnit.status, n: sql<number>`count(*)::int` })
    .from(serialUnit)
    .innerJoin(variant, eq(variant.id, serialUnit.variantId))
    .leftJoin(
      order,
      sql`${order.id} = ${serialUnit.orderId} and ${serialUnit.status} <> 'in_stock'`,
    )
    .leftJoin(customer, eq(customer.id, order.customerId))
    .leftJoin(address, eq(address.id, order.shippingAddressId))
    .where(where)
    .groupBy(serialUnit.status)
  const of = (s: SerialStatus) => tally.find((t) => t.status === s)?.n ?? 0
  const counts = Object.fromEntries(
    SERIAL_TABS.map((t) => [t, t === 'all' ? tally.reduce((n, x) => n + x.n, 0) : of(t)]),
  ) as Record<SerialTab, number>
  return { rows: await serialRows(ctx, found, viewer), total: counts[tab], counts }
}

/** Every variant of a product that tracks serials, with what is on the shelf and not scanned. */
const trackedSql = (ctx: StoreContext, where: SQL = sql`true`) => sql`
  select v.id as variant_id, p.id as product_id, p.title, v.title as variant_title, v.sku,
    v.position, v.media_id,
    greatest(0, coalesce((select sum(l.on_hand) from inventory_level l where l.variant_id = v.id), 0))::int as on_hand,
    (select count(*) from serial_unit u where u.variant_id = v.id and u.status = 'in_stock')::int as in_stock,
    ${numberingSql(sql`v.id`)} as numbering
  from variant v join product p on p.id = v.product_id
  where v.store_id = ${ctx.storeId} and p.track_serials and not p.is_system_test
    and v.archived_at is null
    and not exists (select 1 from variant_component c where c.variant_id = v.id)
    and ${where}`

export type SerialTotals = {
  inStock: number
  withCustomers: number
  /** When the first unit that is with a customer was sold: "Sold since 2 Dec". */
  soldSince: Date | null
  replaced: number
  /** Replaced units whose claim still waits for the brand's answer. */
  waitingForBrand: number
  returned: number
  writtenOff: number
  missing: number
  trackedProducts: number
}

/** The four cards above the list, for the whole store. */
export async function serialTotals(ctx: StoreContext): Promise<SerialTotals> {
  const [units] = await ctx.tx
    .select({
      inStock: sql<number>`count(*) filter (where ${serialUnit.status} = 'in_stock')::int`,
      withCustomers: sql<number>`count(*) filter (where ${serialUnit.status} = 'sold')::int`,
      soldSince: sql<
        string | null
      >`min(${serialUnit.soldAt}) filter (where ${serialUnit.status} = 'sold')`,
      replaced: sql<number>`count(*) filter (where ${serialUnit.status} = 'replaced')::int`,
      // The unit's claim is written out in full: in a one-table select Drizzle drops the table
      // names, so `b.return_request_id = "return_request_id"` compared the brand claim with
      // itself and any waiting claim counted every replaced unit (#1901 audit).
      waitingForBrand: sql<number>`count(*) filter (where ${serialUnit.status} = 'replaced' and exists (
        select 1 from brand_claim b where b.return_request_id = "serial_unit"."return_request_id" and b.status = 'waiting'))::int`,
      returned: sql<number>`count(*) filter (where ${serialUnit.status} = 'returned')::int`,
      writtenOff: sql<number>`count(*) filter (where ${serialUnit.status} = 'written_off')::int`,
    })
    .from(serialUnit)
    .where(eq(serialUnit.storeId, ctx.storeId))
  const [shelf] = await ctx.tx.execute<{ missing: number; products: number }>(sql`
    select coalesce(sum(greatest(0, t.on_hand - t.in_stock)), 0)::int as missing,
      count(distinct t.product_id)::int as products
    from (${trackedSql(ctx)}) t`)
  return {
    inStock: units?.inStock ?? 0,
    withCustomers: units?.withCustomers ?? 0,
    soldSince: units?.soldSince ? new Date(units.soldSince) : null,
    replaced: units?.replaced ?? 0,
    waitingForBrand: units?.waitingForBrand ?? 0,
    returned: units?.returned ?? 0,
    writtenOff: units?.writtenOff ?? 0,
    missing: shelf?.missing ?? 0,
    trackedProducts: shelf?.products ?? 0,
  }
}

export type TrackedVariant = {
  variantId: string
  productId: string
  title: string
  variantTitle: string
  sku: string | null
  imageUrl: string | null
  onHand: number
  inStock: number
  missing: number
  /** Scanned off the box or numbered by us, last time. */
  numbering: SerialNumbering
}

/** The products that track serials, the ones with missing serials first. */
export async function trackedVariants(
  ctx: StoreContext,
  f: { search?: string | undefined; missingOnly?: boolean | undefined; limit: number },
): Promise<TrackedVariant[]> {
  const like = f.search?.trim() ? `%${escapeLike(f.search.trim())}%` : null
  const rows = await ctx.tx.execute<{
    variant_id: string
    product_id: string
    title: string
    variant_title: string
    sku: string | null
    image_url: string | null
    on_hand: number
    in_stock: number
    numbering: SerialNumbering
  }>(sql`
    select t.*, coalesce(
      (select m.url from ${media} m where m.id = t.media_id),
      (select m.url from ${productMedia} pm join ${media} m on m.id = pm.media_id where pm.product_id = t.product_id order by pm.position limit 1)
    ) as image_url
    from (${trackedSql(
      ctx,
      like
        ? sql`(p.title ilike ${like} or v.title ilike ${like} or v.sku ilike ${like} or v.barcode ilike ${like})`
        : undefined,
    )}) t
    ${f.missingOnly ? sql`where t.on_hand > t.in_stock` : sql``}
    order by (t.on_hand > t.in_stock) desc, lower(t.title), t.product_id, t.position
    limit ${f.limit}`)
  return rows.map((r) => ({
    variantId: r.variant_id,
    productId: r.product_id,
    title: r.title,
    variantTitle: r.variant_title,
    sku: r.sku,
    imageUrl: r.image_url,
    onHand: r.on_hand,
    inStock: r.in_stock,
    missing: Math.max(0, r.on_hand - r.in_stock),
    numbering: r.numbering,
  }))
}

/** Rows one export holds; a store past this exports a product at a time. */
const SERIAL_EXPORT_MAX = 10_000

/** Every unit of the tab, search and filters for "Export", without the warranty. */
export async function exportSerials(ctx: StoreContext, f: SerialListFilter, viewer: SerialViewer) {
  const tab = f.tab ?? 'all'
  const rows = await unitQuery(ctx)
    .where(and(filterSql(ctx, f, viewer), tab === 'all' ? undefined : eq(serialUnit.status, tab)))
    .orderBy(...orderBy(f.sort))
    .limit(SERIAL_EXPORT_MAX)
  return rows.map((r) => ({
    product: r.title,
    variant: r.variantTitle,
    sku: r.sku,
    serial: r.unit.serial,
    status: r.unit.status,
    location: r.locationName,
    purchaseOrder: r.purchaseNumber,
    supplier: r.supplierName,
    receivedAt: r.receivedAt,
    order: r.order?.number ?? null,
    customer: viewer.customers && r.order ? r.customerName : null,
    soldAt: r.order ? r.unit.soldAt : null,
    replacedBy: r.unit.status === 'replaced' ? (r.replacedBy?.serial ?? null) : null,
    addedAt: r.unit.createdAt,
  }))
}
