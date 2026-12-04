import {
  allocateProfit,
  computeOrderProfit,
  notSystemTest,
  parseProfitCosts,
  profitFacts,
} from '@commerce/core'
import {
  inventoryLevel,
  order,
  product,
  purchaseOrderLine,
  type StoreTx,
  store,
  variant,
} from '@commerce/db'
import { eq, gt, sql } from 'drizzle-orm'
import { type PaybackVariantFacts, productPayback } from './payback-calc'
import { notDraft, type ReportBuilder, type ReportRow, sumOf } from './types'

/*
 * Product payback (Analytics › Reports, Finance), all time: the date range does not apply
 * (ranged: false). Back and profit come from the same split profit by product uses
 * (computeOrderProfit + allocateProfit over every non-draft, non-test order, cancelled ones
 * included for their real costs); units sold and the last sale count only orders that were not
 * cancelled. The rules live in payback-calc.ts.
 */

type Tally = { back: number; profit: number; sold: number; lastSoldAt: Date | null }

/** Back, profit, units sold and last sale per variant, over every order ever placed. */
async function salesByVariant(tx: StoreTx): Promise<Map<string, Tally>> {
  const orders = await tx.select({ id: order.id, status: order.status }).from(order).where(notDraft)
  const out = new Map<string, Tally>()
  if (orders.length === 0) return out
  const cancelled = new Set(orders.filter((o) => o.status === 'cancelled').map((o) => o.id))
  const [s] = await tx.select({ apps: store.apps }).from(store).limit(1)
  const costs = parseProfitCosts(s?.apps)
  for (const facts of await profitFacts(
    tx,
    orders.map((o) => o.id),
  )) {
    const profit = computeOrderProfit({ ...facts, costs })
    const lines = facts.lines.filter((l) => !l.giftCard)
    const kept = lines.map((l) => Math.max(0, l.quantity - l.restockedQuantity))
    const shares = allocateProfit(
      profit,
      lines.map((l, i) => ({
        grossPaise: l.grossPaise,
        goodsPaise: l.costAtSalePaise === null ? 0 : (kept[i] ?? 0) * l.costAtSalePaise,
      })),
    )
    const counted = !cancelled.has(facts.orderId)
    lines.forEach((l, i) => {
      const share = shares[i]
      if (!share) return
      const t = out.get(l.variantId) ?? { back: 0, profit: 0, sold: 0, lastSoldAt: null }
      t.back += share.profitPaise + share.goodsPaise
      t.profit += share.profitPaise
      if (counted && (kept[i] ?? 0) > 0) {
        t.sold += kept[i] ?? 0
        if (!t.lastSoldAt || facts.placedAt > t.lastSoldAt) t.lastSoldAt = facts.placedAt
      }
      out.set(l.variantId, t)
    })
  }
  return out
}

/** Every variant's purchase orders, stock and sales, summed. */
async function variantFacts(tx: StoreTx): Promise<PaybackVariantFacts[]> {
  const variants = await tx
    .select({
      variantId: variant.id,
      productId: product.id,
      title: product.title,
      costPaise: variant.costPaise,
    })
    .from(variant)
    .innerJoin(product, eq(product.id, variant.productId))
    .where(notSystemTest)
  const received = await tx
    .select({
      variantId: purchaseOrderLine.variantId,
      units: sql<number>`sum(${purchaseOrderLine.received})::int`,
      paise: sql<number>`sum(${purchaseOrderLine.received}::bigint * coalesce(${purchaseOrderLine.landedUnitCostPaise}, ${purchaseOrderLine.unitCostPaise}))::float8`,
      unlanded: sql<boolean>`bool_or(${purchaseOrderLine.landedUnitCostPaise} is null)`,
    })
    .from(purchaseOrderLine)
    .where(gt(purchaseOrderLine.received, 0))
    .groupBy(purchaseOrderLine.variantId)
  const stock = await tx
    .select({
      variantId: inventoryLevel.variantId,
      onHand: sql<number>`sum(greatest(${inventoryLevel.onHand}, 0))::int`,
    })
    .from(inventoryLevel)
    .groupBy(inventoryLevel.variantId)
  const receivedOf = new Map(received.map((r) => [r.variantId, r]))
  const onHandOf = new Map(stock.map((r) => [r.variantId, Number(r.onHand)]))
  const sales = await salesByVariant(tx)
  return variants.map((v) => {
    const r = receivedOf.get(v.variantId)
    const t = sales.get(v.variantId)
    return {
      ...v,
      receivedUnits: Number(r?.units ?? 0),
      receivedCostPaise: Math.round(Number(r?.paise ?? 0)),
      receivedCostEstimated: Boolean(r?.unlanded),
      soldUnits: t?.sold ?? 0,
      onHand: onHandOf.get(v.variantId) ?? 0,
      backPaise: t?.back ?? 0,
      profitPaise: t?.profit ?? 0,
      lastSoldAt: t?.lastSoldAt ?? null,
    }
  })
}

const productPaybackReport: ReportBuilder = async (tx, span) => {
  const { rows, summary } = productPayback(await variantFacts(tx), span.now)
  const out: ReportRow[] = rows.map((r) => ({
    key: r.productId,
    values: {
      product: r.title,
      bought: r.bought,
      sold: r.sold,
      left: r.left,
      putIn: r.putInPaise,
      back: r.backPaise,
      profitSoFar: r.profitPaise,
      payback: r.payback,
      paybackStatus: r.status === 'paid' ? 'paidBack' : (r.status ?? (r.loss ? 'loss' : '')),
      loss: r.loss ? 1 : 0,
      estimated: r.estimated ? 1 : 0,
      lastSold: r.lastSoldAt ? r.lastSoldAt.toISOString() : null,
    },
  }))
  return {
    rows: out,
    totals: {
      bought: sumOf(rows, (r) => r.bought),
      sold: sumOf(rows, (r) => r.sold),
      left: sumOf(rows, (r) => r.left),
      putIn: summary.investedPaise,
      back: summary.backPaise,
      profitSoFar: sumOf(
        rows.filter((r) => !r.noCost),
        (r) => r.profitPaise,
      ),
      payback: summary.payback,
    },
    payback: summary,
  }
}

export const paybackBuilders: Record<string, ReportBuilder> = {
  'product-payback': productPaybackReport,
}
