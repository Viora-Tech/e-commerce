// Pure maths for the product page's Sales card (#56, Shopify's "Sales"); the query is in
// product-sales.service.ts.

/** One order line of the product, with what its order carried. */
export type ProductSaleLine = {
  orderId: string
  /** Who bought: the customer, else the lower-cased email, else the order itself. */
  buyerKey: string
  /** Units ordered. */
  quantity: number
  /** Units sold: ordered minus returned (`NET_UNITS`). */
  netUnits: number
  unitPricePaise: number
  /** The whole order's goods value before discount. */
  orderSubtotalPaise: number
  orderDiscountPaise: number
  /** The IST date the order was placed (`yyyy-mm-dd`), for the card's per-day line. */
  day?: string | undefined
}

export type ProductSales = {
  /** Units sold: ordered minus returned, like every "units sold" number. */
  units: number
  orders: number
  buyers: number
  /** Line value at the price paid, before discounts. */
  grossPaise: number
  /** Gross less this product's share of each order's discount and refunds. */
  netPaise: number
}

/**
 * Sums the product's lines. An order's discount and refunds are shared over its goods by value
 * (the product's lines against the order subtotal), so a product in a mixed cart carries only
 * its part; a share never takes a line below zero.
 */
export function summariseProductSales(
  lines: readonly ProductSaleLine[],
  refundedByOrder: ReadonlyMap<string, number>,
): ProductSales {
  const byOrder = new Map<string, ProductSaleLine[]>()
  for (const line of lines) {
    const list = byOrder.get(line.orderId) ?? []
    list.push(line)
    byOrder.set(line.orderId, list)
  }
  let units = 0
  let grossPaise = 0
  let netPaise = 0
  for (const [orderId, orderLines] of byOrder) {
    const o = orderNet(orderLines, refundedByOrder.get(orderId) ?? 0)
    units += orderLines.reduce((sum, l) => sum + l.netUnits, 0)
    grossPaise += o.gross
    netPaise += o.net
  }
  return {
    units,
    orders: byOrder.size,
    buyers: new Set(lines.map((l) => l.buyerKey)).size,
    grossPaise,
    netPaise,
  }
}

/** One order's lines of the product: their value, and that less its share of discount and refunds. */
function orderNet(
  orderLines: readonly ProductSaleLine[],
  refundedPaise: number,
): { gross: number; net: number } {
  const first = orderLines[0]
  if (!first) return { gross: 0, net: 0 }
  const gross = orderLines.reduce((sum, l) => sum + l.quantity * l.unitPricePaise, 0)
  const subtotal = Math.max(first.orderSubtotalPaise, gross)
  const part = (amount: number) =>
    subtotal > 0 ? Math.round((Math.max(0, amount) * gross) / subtotal) : 0
  const discount = Math.min(gross, part(first.orderDiscountPaise))
  const refund = Math.min(gross - discount, part(refundedPaise))
  return { gross, net: gross - discount - refund }
}

/**
 * Net sales per day over `days` (oldest first), for the card's sparkline: each order's net, as
 * summariseProductSales counts it, on the day it was placed. Days with no sale are 0.
 */
export function dailyNetPaise(
  lines: readonly ProductSaleLine[],
  refundedByOrder: ReadonlyMap<string, number>,
  days: readonly string[],
): number[] {
  const byOrder = new Map<string, ProductSaleLine[]>()
  for (const line of lines) {
    const list = byOrder.get(line.orderId) ?? []
    list.push(line)
    byOrder.set(line.orderId, list)
  }
  const perDay = new Map<string, number>()
  for (const [orderId, orderLines] of byOrder) {
    const day = orderLines[0]?.day
    if (!day) continue
    const { net } = orderNet(orderLines, refundedByOrder.get(orderId) ?? 0)
    perDay.set(day, (perDay.get(day) ?? 0) + net)
  }
  return days.map((d) => perDay.get(d) ?? 0)
}
