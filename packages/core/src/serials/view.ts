/** SOURCE OF TRUTH: SerialRow, serialRows, unitQuery, rowsByIds
 * WHAT:  A unit as every screen shows it: product, what it came in with, the order and customer it
 *        is with, what it replaces, and how much warranty is left.
 * WHY:   The list, a scan and the unit page must say the same thing. Warranty comes from the claim
 *        rules (returns/warranty.ts, aftercare-rules.ts); nothing about it is decided here.
 * WHERE: list.ts, lookup.ts, claim-check.ts.
 */
import {
  address,
  customer,
  location,
  order,
  orderLine,
  product,
  purchaseOrder,
  purchaseOrderLine,
  purchaseOrderReceipt,
  serialUnit,
  store,
  variant,
} from '@commerce/db'
import { eq, inArray, type SQL, sql } from 'drizzle-orm'
import type { StoreContext } from '../context'
import { warrantyEndsAt, warrantyFor } from '../returns/policy'
import { loadReturnPolicy } from '../returns/service'
import { type CoverStart, coverStart } from '../returns/warranty'
import { productCollectionIds, warrantyRuleRows } from '../returns/warranty-rules'
import { type SerialStatus, warrantyDaysLeft } from './rules'

/** What the caller may see: customer names need the permission to read orders. */
export type SerialViewer = { customers: boolean }

export type UnitWarranty = {
  /**
   * `not_sold`: starts when sold. `none`: no warranty set for this product. `unknown`: the order it
   * was sold with is no longer on record.
   */
  state: 'not_sold' | 'covered' | 'ended' | 'none' | 'unknown'
  endsAt: Date | null
  /** Whole days left; null unless `covered` or `ended` (0). */
  daysLeft: number | null
  startsAt: Date | null
  /** Counted from the delivery day, or (no delivery day known) from the order day. */
  startFrom: CoverStart['startFrom'] | null
}

export type SerialRow = {
  id: string
  serial: string
  status: SerialStatus
  product: {
    id: string
    title: string
    variantId: string
    /** Null for a product without options. */
    variantTitle: string | null
    sku: string | null
    imageUrl: string | null
  }
  location: { id: string; name: string } | null
  /** Null when it was added by hand. */
  cameInWith: { purchaseOrderId: string; number: number; receivedAt: Date | null } | null
  addedAt: Date
  /** Null while in stock, and once the order was deleted. */
  order: {
    id: string
    number: number
    placedAt: Date
    soldAt: Date | null
    /** Null without the permission to read orders. */
    customerName: string | null
  } | null
  /** The faulty unit it was sent for, and the new unit sent instead of it. */
  replaces: { id: string; serial: string } | null
  replacedBy: { id: string; serial: string } | null
  warranty: UnitWarranty
}

export const customerNameSql = sql<
  string | null
>`coalesce(nullif(trim(${customer.name}), ''), nullif(trim(${address.name}), ''), ${order.email}, ${order.phone})`

const imageSql = sql<string | null>`coalesce(
  (select m.url from media m where m.id = ${variant.mediaId}),
  (select m.url from product_media pm join media m on m.id = pm.media_id where pm.product_id = ${product.id} order by pm.position limit 1))`

/** `serial_unit` with everything its row shows; the same joins back search and the counts. */
export const unitQuery = (ctx: StoreContext) =>
  ctx.tx
    .select({
      unit: serialUnit,
      productId: product.id,
      title: product.title,
      vendor: product.vendor,
      variantTitle: variant.title,
      sku: variant.sku,
      imageUrl: imageSql,
      locationName: location.name,
      purchaseOrderId: purchaseOrder.id,
      purchaseNumber: purchaseOrder.number,
      supplierId: purchaseOrder.supplierId,
      supplierName: purchaseOrder.supplierName,
      receivedAt: purchaseOrderReceipt.receivedAt,
      order: {
        id: order.id,
        number: order.number,
        placedAt: order.placedAt,
        deliveredAt: order.deliveredAt,
        totalPaise: order.totalPaise,
        paymentStatus: order.paymentStatus,
        paymentMethod: order.paymentMethod,
      },
      phone: sql<string | null>`coalesce(${order.phone}, ${address.phone})`,
      customerId: order.customerId,
      customerName: customerNameSql,
      unitPricePaise: orderLine.unitPricePaise,
      replaces: sql<{ id: string; serial: string } | null>`(
        select json_build_object('id', o.id, 'serial', o.serial) from serial_unit o
        where o.replaced_by_id = ${serialUnit.id} and o.status = 'replaced' limit 1)`,
      replacedBy: sql<{ id: string; serial: string } | null>`(
        select json_build_object('id', n.id, 'serial', n.serial) from serial_unit n
        where n.id = ${serialUnit.replacedById})`,
    })
    .from(serialUnit)
    .innerJoin(variant, eq(variant.id, serialUnit.variantId))
    .innerJoin(product, eq(product.id, variant.productId))
    .leftJoin(location, eq(location.id, serialUnit.locationId))
    .leftJoin(purchaseOrderLine, eq(purchaseOrderLine.id, serialUnit.purchaseOrderLineId))
    .leftJoin(purchaseOrder, eq(purchaseOrder.id, purchaseOrderLine.purchaseOrderId))
    .leftJoin(purchaseOrderReceipt, eq(purchaseOrderReceipt.id, serialUnit.purchaseOrderReceiptId))
    // A unit back in stock keeps its last order on record; nobody has it, so it is not shown.
    .leftJoin(order, heldOrder)
    .leftJoin(orderLine, eq(orderLine.id, serialUnit.orderLineId))
    .leftJoin(customer, eq(customer.id, order.customerId))
    .leftJoin(address, eq(address.id, order.shippingAddressId))

const heldOrder: SQL = sql`${order.id} = ${serialUnit.orderId} and ${serialUnit.status} <> 'in_stock'`

export type JoinedUnit = Awaited<ReturnType<typeof unitQuery>>[number]

/** Rows as the screens show them, with each unit's warranty. */
export async function serialRows(
  ctx: StoreContext,
  rows: readonly JoinedUnit[],
  viewer: SerialViewer,
  now = new Date(),
): Promise<SerialRow[]> {
  const warranties = await unitWarranties(ctx, rows, now)
  return rows.map((r) => ({
    id: r.unit.id,
    serial: r.unit.serial,
    status: r.unit.status,
    product: {
      id: r.productId,
      title: r.title,
      variantId: r.unit.variantId,
      variantTitle: /^(default( title)?)?$/i.test(r.variantTitle.trim()) ? null : r.variantTitle,
      sku: r.sku,
      imageUrl: r.imageUrl,
    },
    location:
      r.unit.locationId && r.locationName ? { id: r.unit.locationId, name: r.locationName } : null,
    cameInWith:
      r.purchaseOrderId && r.purchaseNumber !== null
        ? {
            purchaseOrderId: r.purchaseOrderId,
            number: r.purchaseNumber,
            receivedAt: r.receivedAt,
          }
        : null,
    addedAt: r.unit.createdAt,
    order: r.order
      ? {
          id: r.order.id,
          number: r.order.number,
          placedAt: r.order.placedAt,
          soldAt: r.unit.soldAt,
          customerName: viewer.customers ? r.customerName : null,
        }
      : null,
    replaces: r.order ? r.replaces : null,
    replacedBy: r.unit.status === 'replaced' ? r.replacedBy : null,
    warranty: warranties.get(r.unit.id) ?? NOT_SOLD,
  }))
}

const blank = { endsAt: null, daysLeft: null, startsAt: null, startFrom: null }
const NOT_SOLD: UnitWarranty = { state: 'not_sold', ...blank }

/** Cover of each unit, by the same rules and start date a claim uses. */
async function unitWarranties(
  ctx: StoreContext,
  rows: readonly JoinedUnit[],
  now: Date,
): Promise<Map<string, UnitWarranty>> {
  const out = new Map<string, UnitWarranty>()
  if (rows.length === 0) return out
  const [policy, rules, [s]] = await Promise.all([
    loadReturnPolicy(ctx),
    warrantyRuleRows(ctx),
    ctx.tx.select({ timezone: store.timezone }).from(store).where(eq(store.id, ctx.storeId)),
  ])
  const collections = rules.some((r) => r.kind === 'collection')
    ? await productCollectionIds(
        ctx,
        rows.map((r) => r.productId),
      )
    : new Map<string, string[]>()
  const starts = new Map<string, CoverStart>()
  for (const r of rows) {
    if (r.order && !starts.has(r.order.id)) {
      starts.set(r.order.id, await coverStart(ctx, r.order))
    }
  }
  for (const r of rows) {
    const cover = warrantyFor(policy.warranty, rules, {
      productId: r.productId,
      brand: r.vendor,
      collectionIds: collections.get(r.productId),
    })
    // With claims off and no rule for it, the usual length is only a default nobody chose.
    const set = policy.warranty.enabled || cover.from !== 'usual'
    const start = r.order ? starts.get(r.order.id) : undefined
    if (!cover.term || !set) out.set(r.unit.id, { state: 'none', ...blank })
    else if (r.unit.status === 'in_stock') out.set(r.unit.id, NOT_SOLD)
    else if (!start) {
      const never = r.unit.status === 'written_off' && r.unit.soldAt === null
      out.set(r.unit.id, never ? NOT_SOLD : { state: 'unknown', ...blank })
    } else {
      const timeZone = s?.timezone || undefined
      const endsAt = warrantyEndsAt(start.startsAt, cover.term, timeZone)
      const covered = now.getTime() <= endsAt.getTime()
      out.set(r.unit.id, {
        state: covered ? 'covered' : 'ended',
        endsAt,
        daysLeft: warrantyDaysLeft(endsAt, now, timeZone),
        startsAt: start.startsAt,
        startFrom: start.startFrom,
      })
    }
  }
  return out
}

/** These units, in the order asked for. */
export async function rowsByIds(
  ctx: StoreContext,
  ids: readonly string[],
  viewer: SerialViewer,
): Promise<SerialRow[]> {
  if (ids.length === 0) return []
  const rows = await unitQuery(ctx).where(inArray(serialUnit.id, [...ids]))
  const views = await serialRows(ctx, rows, viewer)
  return ids.flatMap((id) => views.find((v) => v.id === id) ?? [])
}
