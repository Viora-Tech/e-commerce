/** SOURCE OF TRUTH: listWeightDisputes, productRecharges, rechargedWhere
 * WHAT:  the parcels a courier charged more than booked or at a higher weight than sent
 *        (recharge.ts, as SQL): the Weight disputes list on Shipments, and one product's
 *        re-charged parcels for its page's warning.
 * WHY:   the merchant raises a weight dispute with the courier per AWB, with booked against
 *        charged weight and the extra ₹, before the courier's window to dispute closes.
 * WHERE: api shipments.weightDisputes, shipments.productRecharges.
 */
import { address, customer, order, orderLine, type StoreTx, shipment, variant } from '@commerce/db'
import {
  and,
  count,
  desc,
  eq,
  gte,
  ilike,
  inArray,
  isNotNull,
  ne,
  or,
  type SQL,
  sql,
} from 'drizzle-orm'
import { RECHARGE_MIN_GRAMS, RECHARGE_MIN_PAISE, rechargeOf } from './recharge'

const DAY_MS = 86_400_000

/** A product whose parcels were re-charged this often in the window gets the warning. */
export const PRODUCT_RECHARGE_MIN = 2
export const PRODUCT_RECHARGE_DAYS = 60

/** `rechargeOf(...).recharged` in SQL, for a live (not cancelled) billed shipment. */
export function rechargedWhere(): SQL {
  return and(
    isNotNull(shipment.billedChargePaise),
    ne(shipment.status, 'cancelled'),
    or(
      sql`${shipment.billedChargePaise} - ${shipment.bookedChargePaise} >= ${RECHARGE_MIN_PAISE}`,
      sql`${shipment.chargedWeightGrams} - ${shipment.weightGrams} > ${RECHARGE_MIN_GRAMS}`,
    ),
  ) as SQL
}

const columns = {
  id: shipment.id,
  orderId: shipment.orderId,
  orderNumber: order.number,
  fulfillmentOrderId: shipment.fulfillmentOrderId,
  provider: shipment.provider,
  waybill: shipment.waybill,
  status: shipment.status,
  weightGrams: shipment.weightGrams,
  chargedWeightGrams: shipment.chargedWeightGrams,
  bookedChargePaise: shipment.bookedChargePaise,
  billedChargePaise: shipment.billedChargePaise,
  billedAt: shipment.billedAt,
  billedZone: shipment.billedZone,
  billedMode: shipment.billedMode,
  billedSource: shipment.billedSource,
  createdAt: shipment.createdAt,
}

type Facts = {
  weightGrams: number | null
  chargedWeightGrams: number | null
  bookedChargePaise: number | null
  billedChargePaise: number | null
}

const withRecharge = <T extends Facts>(r: T) => ({ ...r, ...rechargeOf(r) })

export type WeightDisputeFilter = {
  page: number
  perPage: number
  search?: string | undefined
  provider?: string | undefined
  /** Charged on or after this (ISO). */
  billedFrom?: string | undefined
}

/** One page of re-charged parcels, newest charge first, with the total. */
export async function listWeightDisputes(tx: StoreTx, input: WeightDisputeFilter) {
  const number = /^#?(\d{1,9})$/.exec(input.search?.trim() ?? '')?.[1]
  const where = and(
    rechargedWhere(),
    input.provider ? eq(shipment.provider, input.provider) : undefined,
    input.billedFrom ? gte(shipment.billedAt, new Date(input.billedFrom)) : undefined,
    input.search
      ? or(
          ilike(shipment.waybill, `%${input.search}%`),
          ilike(address.name, `%${input.search}%`),
          number ? eq(order.number, Number(number)) : undefined,
        )
      : undefined,
  )
  const from = () =>
    tx
      .select({
        ...columns,
        shipToName: sql<string | null>`coalesce(${address.name}, ${customer.name})`,
      })
      .from(shipment)
      .innerJoin(order, eq(order.id, shipment.orderId))
      .leftJoin(address, eq(address.id, order.shippingAddressId))
      .leftJoin(customer, eq(customer.id, order.customerId))
  const [total] = await tx
    .select({ n: count() })
    .from(shipment)
    .innerJoin(order, eq(order.id, shipment.orderId))
    .leftJoin(address, eq(address.id, order.shippingAddressId))
    .where(where)
  const rows = await from()
    .where(where)
    .orderBy(desc(shipment.billedAt), desc(shipment.createdAt))
    .limit(input.perPage)
    .offset((input.page - 1) * input.perPage)
  /* The extra across every listed parcel, for the page's summary line. */
  const [sum] = await tx
    .select({
      extra: sql<number>`coalesce(sum(greatest(${shipment.billedChargePaise} - coalesce(${shipment.bookedChargePaise}, ${shipment.billedChargePaise}), 0)), 0)::int`,
    })
    .from(shipment)
    .innerJoin(order, eq(order.id, shipment.orderId))
    .leftJoin(address, eq(address.id, order.shippingAddressId))
    .where(where)
  return {
    items: rows.map(withRecharge),
    total: total?.n ?? 0,
    extraPaise: sum?.extra ?? 0,
  }
}

/**
 * The parcels carrying `productId` that were re-charged, booked in the last
 * PRODUCT_RECHARGE_DAYS, newest first; `warn` once there are PRODUCT_RECHARGE_MIN of them.
 */
export async function productRecharges(tx: StoreTx, productId: string, now = new Date()) {
  const since = new Date(now.getTime() - PRODUCT_RECHARGE_DAYS * DAY_MS)
  const orders = tx
    .selectDistinct({ id: orderLine.orderId })
    .from(orderLine)
    .innerJoin(variant, eq(variant.id, orderLine.variantId))
    .where(eq(variant.productId, productId))
  const rows = await tx
    .select(columns)
    .from(shipment)
    .innerJoin(order, eq(order.id, shipment.orderId))
    .where(and(rechargedWhere(), gte(shipment.createdAt, since), inArray(shipment.orderId, orders)))
    .orderBy(desc(shipment.billedAt))
    .limit(20)
  const items = rows.map(withRecharge)
  return {
    items,
    days: PRODUCT_RECHARGE_DAYS,
    warn: items.length >= PRODUCT_RECHARGE_MIN,
    extraPaise: items.reduce((s, r) => s + r.extraPaise, 0),
  }
}
