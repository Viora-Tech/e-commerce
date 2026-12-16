/**
 * SOURCE OF TRUTH: custom analytics query SQL — WHAT every query field as one fixed SQL
 * expression per table, and WHERE / HAVING compiled to SQL with bound values / WHY a
 * merchant's (or a model's) text only ever reaches the database as a parameter: field names
 * pick from these maps, values are bound, operators come from a closed list.
 */
import { countsAsOrder, NET_UNITS, newMoney, notTestOrder, RETURNED_UNITS } from '@commerce/core'
import type { QueryCondition, QueryOperator, QueryTable } from '@commerce/core/analytics-query'
import { fieldOf } from '@commerce/core/analytics-query'
import { INDIAN_STATE_NAMES } from '@commerce/core/states'
import {
  address,
  collection,
  collectionProduct,
  customer,
  order,
  orderLine,
  product,
  refund,
  store,
  variant,
} from '@commerce/db'
import { type SQL, sql } from 'drizzle-orm'
import { PLACED_ORDER, SALES_ORDER } from './sales-definition'

/** Units sold on a line (ordered minus returned), for tools that sum it beside the query. */
export { NET_UNITS }

const IST = sql.raw(`'Asia/Kolkata'`)

/** How customer names may show: in full (staff who read customers), first name only (AI), or not at all. */
export type CustomerNames = 'full' | 'first' | 'hidden'

export type TableSql = {
  /** Metric and dimension expressions by field name. */
  exprs: Record<string, SQL>
  /** Filter-only fields: an EXISTS around a test on the inner value (one row, many values). */
  filters: Record<string, (test: (value: SQL) => SQL) => SQL>
  /** The rows: FROM and its joins. */
  from: SQL
  /** Rows that always count, before the merchant's WHERE. */
  base: SQL
  /** The instant SINCE / UNTIL and the calendar fields read. */
  at: SQL
}

function calendar(at: SQL): Record<string, SQL> {
  const local = sql`(${at} at time zone ${IST})`
  return {
    day: sql`to_char(${local}, 'YYYY-MM-DD')`,
    week: sql`to_char(date_trunc('week', ${local}), 'YYYY-MM-DD')`,
    month: sql`to_char(${local}, 'YYYY-MM')`,
    year: sql`to_char(${local}, 'YYYY')`,
  }
}

function customerName(names: CustomerNames): SQL {
  if (names === 'first') return sql`split_part(trim(coalesce(${customer.name}, '')), ' ', 1)`
  return sql`coalesce(${customer.name}, '')`
}

/** What an order carries, shared by the tables built on orders. */
function orderExprs(names: CustomerNames): Record<string, SQL> {
  return {
    state: sql`coalesce(${address.stateCode}, '')`,
    city: sql`coalesce(${address.city}, '')`,
    payment_method: sql`coalesce(${order.paymentMethod}, '')`,
    channel: sql`coalesce(${order.attribution} ->> 'channel', '')`,
    source: sql`coalesce(${order.attribution} ->> 'source', '')`,
    discount_code: sql`coalesce(${order.discountCode}, '')`,
    customer_name: customerName(names),
  }
}

/** Placed, real orders that are not cancelled: what every sales number counts (`sales-definition.ts`). */
const LIVE_ORDER: SQL = SALES_ORDER
/** Placed, real orders, cancelled ones too: the rows when a query reads a cancelled_* metric. */
const PLACED: SQL = PLACED_ORDER
/** Inside an aggregate: the row is an order that is not cancelled. */
const KEPT = sql`${order.status} <> 'cancelled'`

/** Metrics that read cancelled orders; any other metric leaves them out with FILTER. */
export const CANCELLED_METRICS = new Set(['cancelled_orders', 'cancelled_sales', 'cancel_rate'])

/** This order is the customer's first one ever (not cancelled, not a test): a new customer. */
const FIRST_ORDER = sql`not exists (select 1 from ${order} earlier
  where earlier.customer_id = ${order.customerId} and earlier.placed_at < ${order.placedAt}
    and earlier.status not in ('draft', 'cancelled') and not earlier.is_test)`

const ORDER_JOINS = sql`left join ${address} on ${address.id} = ${order.shippingAddressId}
  left join ${customer} on ${customer.id} = ${order.customerId}`

/** The order's store row (one per order), for its default GST rate and composition switch. */
const ORDER_STORE = sql`(select ${store.gstRatePercent} as rate,
    coalesce(${store.apps} #>> '{settings,core,tax,composition}', '') = 'true' as composition
  from ${store} where ${store.id} = ${order.storeId})`

/**
 * The GST rate inside a line of an Indian order that saved no GST (a Shopify import, or placed
 * before Charge GST was on), as estimatedGst (order/profit-gst.ts) works it out: none under
 * the composition scheme or on a gift card; else the line's own rate, nothing for a product
 * without Charge GST, else the variant's, the product's, the store's, 18.
 */
const ESTIMATED_LINE_GST = sql`(select case
    when s.composition or ${orderLine.giftCard} then 0
    when ${orderLine.gstRatePercent} > 0 then ${orderLine.gstRatePercent}
    when ${variant.taxable} = false then 0
    else greatest(0, coalesce(${variant.gstRatePercent}, ${product.gstRatePercent}, s.rate, 18))
  end from ${ORDER_STORE} s)`

/**
 * A line's sales without the GST inside its prices, the way PROFIT_FORMULA counts net sales
 * (order/profit.ts) and so Analytics › Profit: exports keep the price whole; an Indian order
 * that saved its GST takes its own GST share off ((total − GST) ÷ total); one that saved none
 * takes the line's GST rate off (price × 100 ÷ (100 + rate)). Indian prices include GST, so
 * profit from the price as charged would count the GST as profit (Ask AI, 9 Dec).
 */
const exGst = (paise: SQL) => sql`(${paise} * case
    when ${order.taxRegime} <> 'domestic_gst' or ${order.totalPaise} <= 0 then 1
    when ${order.taxPaise} > 0
      then greatest(0, ${order.totalPaise} - ${order.taxPaise})::numeric / ${order.totalPaise}
    else 100::numeric / (100 + coalesce(${ESTIMATED_LINE_GST}, 18))
  end)`

/** Not cancelled, and a sale of its own: not a replacement paid with the old order's money. */
const KEPT_SALE = sql`${KEPT} and ${countsAsOrder}`

/** A sum over orders not cancelled, as it was charged (GST). */
const keptSum = (x: SQL) => sql`coalesce(sum(${x}) filter (where ${KEPT}), 0)::bigint`
/** A sales sum over orders not cancelled; a replacement order adds only its new money. */
const keptMoney = (x: SQL) => keptSum(newMoney(sql`(${x})`))

/**
 * `withCancelled`: the query reads a cancelled_* metric, so cancelled orders are rows too;
 * every other metric still leaves them out (FILTER), so its numbers never change.
 */
export function tableSql(
  table: QueryTable,
  names: CustomerNames,
  opts: { withCancelled?: boolean } = {},
): TableSql {
  if (table === 'sales') {
    const customersExpr = sql`count(distinct ${order.customerId}) filter (where ${KEPT_SALE})`
    const newExpr = sql`count(distinct ${order.customerId}) filter (where ${KEPT_SALE} and ${FIRST_ORDER})`
    return {
      exprs: {
        // The shared definitions (sales-definition.ts), kept to orders not cancelled.
        net_sales: keptMoney(sql`${order.subtotalPaise} - ${order.discountPaise}`),
        gross_sales: keptMoney(sql`${order.subtotalPaise}`),
        discounts: keptMoney(sql`${order.discountPaise}`),
        shipping: keptMoney(sql`${order.shippingPaise}`),
        taxes: keptSum(sql`${order.taxPaise}`),
        total_sales: keptMoney(sql`${order.totalPaise}`),
        orders: sql`(count(*) filter (where ${KEPT_SALE}))::int`,
        average_order_value: sql`coalesce(round(avg(${newMoney(order.totalPaise)}) filter (where ${KEPT_SALE})), 0)::bigint`,
        cod_orders: sql`(count(*) filter (where ${KEPT_SALE} and ${order.paymentMethod} = 'cod'))::int`,
        customers: sql`${customersExpr}::int`,
        new_customers: sql`${newExpr}::int`,
        returning_customers: sql`(${customersExpr} - ${newExpr})::int`,
        cancelled_orders: sql`(count(*) filter (where not ${KEPT}))::int`,
        cancelled_sales: sql`coalesce(sum(${order.totalPaise}) filter (where not ${KEPT}), 0)::bigint`,
        cancel_rate: sql`coalesce((count(*) filter (where not ${KEPT}))::float8 / nullif(count(*), 0), 0)`,
        ...calendar(sql`${order.placedAt}`),
        ...orderExprs(names),
        payment_status: sql`${order.paymentStatus}`,
        fulfillment_status: sql`${order.fulfillmentStatus}`,
      },
      filters: {
        product_title: (test) =>
          sql`exists (select 1 from ${orderLine} ol2 join ${variant} v2 on v2.id = ol2.variant_id
            join ${product} p2 on p2.id = v2.product_id
            where ol2.order_id = ${order.id} and ${test(sql`coalesce(p2.title, ol2.title, '')`)})`,
        sku: (test) =>
          sql`exists (select 1 from ${orderLine} ol2 join ${variant} v2 on v2.id = ol2.variant_id
            where ol2.order_id = ${order.id} and ${test(sql`coalesce(v2.sku, '')`)})`,
      },
      from: sql`${order} ${ORDER_JOINS}`,
      base: opts.withCancelled ? PLACED : LIVE_ORDER,
      at: sql`${order.placedAt}`,
    }
  }
  if (table === 'products') {
    return {
      exprs: {
        // A replacement with no new money is not one more unit sold; its cost still counts.
        net_quantity: sql`coalesce(sum(${NET_UNITS}) filter (where ${countsAsOrder}), 0)::int`,
        ordered_quantity: sql`coalesce(sum(${orderLine.quantity}) filter (where ${countsAsOrder}), 0)::int`,
        gross_sales: sql`coalesce(sum(${newMoney(sql`(${orderLine.quantity} * ${orderLine.unitPricePaise})`)}), 0)::bigint`,
        cost: sql`coalesce(sum(${orderLine.quantity} * ${orderLine.costAtSalePaise}), 0)::bigint`,
        // Profit only where the cost is known: a missing cost is never read as ₹0 (audit, 5 Dec).
        // Before GST, as Analytics › Profit counts sales: the GST inside a price is never profit.
        gross_profit: sql`coalesce(round(sum(${NET_UNITS} * (${exGst(newMoney(orderLine.unitPricePaise))} - ${orderLine.costAtSalePaise})) filter (where ${orderLine.costAtSalePaise} is not null)), 0)::bigint`,
        sales_with_cost: sql`coalesce(round(sum(${NET_UNITS} * ${exGst(newMoney(orderLine.unitPricePaise))}) filter (where ${orderLine.costAtSalePaise} is not null)), 0)::bigint`,
        products_without_cost: sql`(count(distinct coalesce(${product.id}::text, ${orderLine.title})) filter (where ${orderLine.costAtSalePaise} is null))::int`,
        orders: sql`(count(distinct ${order.id}) filter (where ${countsAsOrder}))::int`,
        customers: sql`(count(distinct ${order.customerId}) filter (where ${countsAsOrder}))::int`,
        returned_quantity: sql`coalesce(sum(${RETURNED_UNITS}), 0)::int`,
        return_rate: sql`coalesce(sum(${RETURNED_UNITS})::float8 / nullif(sum(${orderLine.quantity}), 0), 0)`,
        product_title: sql`coalesce(${product.title}, ${orderLine.title}, '')`,
        variant_title: sql`coalesce(${variant.title}, ${orderLine.variantTitle}, '')`,
        sku: sql`coalesce(${variant.sku}, '')`,
        vendor: sql`coalesce(${product.vendor}, '')`,
        product_type: sql`coalesce(${product.productType}, '')`,
        ...calendar(sql`${order.placedAt}`),
        ...orderExprs(names),
      },
      filters: {
        collection: (test) =>
          sql`exists (select 1 from ${collectionProduct} join ${collection} on ${collection.id} = ${collectionProduct.collectionId}
            where ${collectionProduct.productId} = ${product.id} and ${test(sql`${collection.title}`)})`,
        product_tag: (test) =>
          sql`exists (select 1 from unnest(${product.tags}) as tag(value) where ${test(sql`tag.value`)})`,
      },
      // Left joins: a line whose variant or product was deleted still counts, under its own title.
      from: sql`${orderLine} join ${order} on ${order.id} = ${orderLine.orderId}
        left join ${variant} on ${variant.id} = ${orderLine.variantId}
        left join ${product} on ${product.id} = ${variant.productId}
        ${ORDER_JOINS}`,
      base: LIVE_ORDER,
      at: sql`${order.placedAt}`,
    }
  }
  return {
    exprs: {
      amount_refunded: sql`coalesce(sum(${refund.amountPaise}), 0)::bigint`,
      refunds: sql`count(*)::int`,
      orders: sql`count(distinct ${refund.orderId})::int`,
      ...calendar(sql`${refund.createdAt}`),
      refund_method: sql`coalesce(${refund.method}, 'gateway')`,
      reason: sql`coalesce(${refund.reason}, '')`,
      payment_method: sql`coalesce(${order.paymentMethod}, '')`,
      channel: sql`coalesce(${order.attribution} ->> 'channel', '')`,
    },
    filters: {},
    from: sql`${refund} join ${order} on ${order.id} = ${refund.orderId}`,
    // Money sent back on real orders, cancelled ones included: it left the store either way.
    base: sql`${refund.status} in ('processed', 'manual') and ${order.status} <> 'draft' and ${notTestOrder}`,
    at: sql`${refund.createdAt}`,
  }
}

/** A state typed by name ("Maharashtra") matches the code the address keeps ("MH"). */
function stateValue(v: string): string {
  const named = Object.entries(INDIAN_STATE_NAMES).find(
    ([, name]) => name.toLowerCase() === v.trim().toLowerCase(),
  )
  return named ? named[0] : v
}

const SQL_OP: Record<'=' | '<' | '<=' | '>' | '>=', SQL> = {
  '=': sql.raw('='),
  '<': sql.raw('<'),
  '<=': sql.raw('<='),
  '>': sql.raw('>'),
  '>=': sql.raw('>='),
}

/** One case-insensitive text test; every value is a bound parameter. */
function textTest(value: SQL, op: QueryOperator, values: string[]): SQL {
  const v = sql`lower(${values[0] ?? ''}::text)`
  const x = sql`lower(${value})`
  switch (op) {
    case 'in':
      return sql`${x} in (${sql.join(
        values.map((each) => sql`lower(${each}::text)`),
        sql`, `,
      )})`
    case 'contains':
      return sql`strpos(${x}, ${v}) > 0`
    case 'starts_with':
      return sql`starts_with(${x}, ${v})`
    case 'ends_with':
      return sql`right(${x}, char_length(${v})) = ${v}`
    case '!=':
      return sql`${x} <> ${v}`
    default:
      return sql`${x} ${SQL_OP[op]} ${v}`
  }
}

/** WHERE as SQL. `!=` on a filter-only field means "no row has it", like NOT … = …. */
export function whereSql(c: QueryCondition, t: TableSql, table: QueryTable): SQL {
  if (c.kind === 'not') return sql`(not ${whereSql(c.item, t, table)})`
  if (c.kind !== 'compare') {
    return sql`(${sql.join(
      c.items.map((i) => whereSql(i, t, table)),
      sql.raw(c.kind === 'and' ? ' and ' : ' or '),
    )})`
  }
  const values = c.values.map((v) => (c.field === 'state' ? stateValue(String(v)) : String(v)))
  const multi = t.filters[c.field]
  if (multi) {
    if (c.op === '!=') return sql`(not ${multi((value) => textTest(value, '=', values))})`
    return multi((value) => textTest(value, c.op, values))
  }
  const expr = t.exprs[c.field]
  if (!expr || fieldOf(table, c.field)?.role !== 'dimension') {
    throw new Error(`No SQL for WHERE field ${c.field}`)
  }
  return textTest(expr, c.op, values)
}

/** HAVING as SQL: a metric's total against a number, money typed in rupees. */
export function havingSql(c: QueryCondition, t: TableSql, table: QueryTable): SQL {
  if (c.kind === 'not') return sql`(not ${havingSql(c.item, t, table)})`
  if (c.kind !== 'compare') {
    return sql`(${sql.join(
      c.items.map((i) => havingSql(i, t, table)),
      sql.raw(c.kind === 'and' ? ' and ' : ' or '),
    )})`
  }
  const field = fieldOf(table, c.field)
  const expr = t.exprs[c.field]
  if (!expr || field?.role !== 'metric') throw new Error(`No SQL for HAVING field ${c.field}`)
  const n = Number(c.values[0])
  // Money is typed in rupees (kept in paise), a percent as 16.3 (kept as 0.163).
  const value =
    field.type === 'money' ? Math.round(n * 100) : field.type === 'percent' ? n / 100 : n
  const op = c.op === '!=' ? sql.raw('<>') : SQL_OP[c.op as keyof typeof SQL_OP]
  if (!op) throw new Error(`HAVING cannot use ${c.op}`)
  return sql`${expr} ${op} ${value}::numeric`
}
