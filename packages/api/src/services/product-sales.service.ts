import { NET_UNITS, newMoney } from '@commerce/core'
import type { StoreTx } from '@commerce/db'
import { order, orderLine, refund, variant } from '@commerce/db'
import { and, eq, gte, inArray, sql } from 'drizzle-orm'
import { istIsoDate } from './analytics-buckets'
import { dailyNetPaise, type ProductSales, summariseProductSales } from './product-sales'
import { counted } from './reports/types'

/** The window the product page's sales card covers. */
const PRODUCT_SALES_DAYS = 90

type ProductSalesCard = ProductSales & {
  days: number
  from: Date
  /** Net sales per IST day over the window, oldest first (the card's sparkline). */
  daily: { day: string; netPaise: number }[]
}

/** The window's IST dates, oldest first, ending today. */
function windowDays(now: Date): string[] {
  return Array.from({ length: PRODUCT_SALES_DAYS }, (_, i) =>
    istIsoDate(new Date(now.getTime() - (PRODUCT_SALES_DAYS - 1 - i) * 86_400_000)),
  )
}

/**
 * The product page's Sales card (#56, Shopify's "Sales"): units sold (net of returns), buyers and net revenue of the
 * product's variants, by the reports' rules: drafts, test-mode and cancelled orders never count
 * (`counted`), and refunds are the processed or manual ones, as in the sales reports.
 */
export async function productSales(
  tx: StoreTx,
  productId: string,
  now: Date = new Date(),
): Promise<ProductSalesCard> {
  const from = new Date(now.getTime() - PRODUCT_SALES_DAYS * 86_400_000)
  const lines = await tx
    .select({
      orderId: order.id,
      buyerKey: sql<string>`coalesce(${order.customerId}::text, lower(${order.email}), ${order.id}::text)`,
      quantity: orderLine.quantity,
      netUnits: sql<number>`${NET_UNITS}`.mapWith(Number),
      // On a replacement order only the new money counts (core order/replacement-sql.ts).
      unitPricePaise: newMoney(orderLine.unitPricePaise),
      orderSubtotalPaise: newMoney(order.subtotalPaise),
      orderDiscountPaise: newMoney(order.discountPaise),
      placedAt: order.placedAt,
    })
    .from(orderLine)
    .innerJoin(order, eq(order.id, orderLine.orderId))
    .innerJoin(variant, eq(variant.id, orderLine.variantId))
    .where(
      and(
        eq(variant.productId, productId),
        eq(orderLine.giftCard, false),
        counted,
        gte(order.placedAt, from),
      ),
    )
  const orderIds = [...new Set(lines.map((l) => l.orderId))]
  const refunds = orderIds.length
    ? await tx
        .select({
          orderId: refund.orderId,
          amountPaise: sql<number>`coalesce(sum(${refund.amountPaise}), 0)::int`,
        })
        .from(refund)
        .where(
          and(inArray(refund.orderId, orderIds), inArray(refund.status, ['processed', 'manual'])),
        )
        .groupBy(refund.orderId)
    : []
  const refunded = new Map(refunds.map((r) => [r.orderId, Number(r.amountPaise)]))
  const days = windowDays(now)
  const dated = lines.map((l) => ({ ...l, day: istIsoDate(l.placedAt) }))
  const daily = dailyNetPaise(dated, refunded, days)
  return {
    ...summariseProductSales(lines, refunded),
    days: PRODUCT_SALES_DAYS,
    from,
    daily: days.map((day, i) => ({ day, netPaise: daily[i] ?? 0 })),
  }
}
