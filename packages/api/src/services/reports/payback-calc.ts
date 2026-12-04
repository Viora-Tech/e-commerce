/*
 * Product payback (Analytics › Reports, Finance): for each product, the money put into stock
 * against the cash its sales have brought back so far, all time. Pure, so the rules can be
 * tested without a database; reports/payback.ts loads the facts.
 *
 * - Put in: Σ received × landed unit cost over purchase order lines. A variant with no received
 *   purchase order lines but with sales or stock falls back to (sold + on hand) × its cost, and
 *   the product is marked estimated.
 * - Back: the product's share of each order (allocateProfit, as profit by product splits it):
 *   net sales less payment fees, delivery, packing and RTO, which is profit + cost of goods.
 * - Paid back: Back ≥ Put in and Profit so far not below 0. Loss: Profit so far below 0 (a
 *   product selling at a loss is never Paid back, even with Back ≥ Put in). Slow: stock left
 *   and no sale in the last 30 days; a loss product can also be Slow.
 * - No cost: a variant with no received purchase order lines and no variant cost has no Put in
 *   at all. Its money (Back, profit, unsold stock) is left out of the row and of the summary,
 *   so its sales cannot inflate Earned back. A product where every active variant is like that
 *   is shown with status 'noCost'; one where only some are keeps its row from the costed
 *   variants and is marked estimated.
 */

export const SLOW_AFTER_DAYS = 30
const DAY_MS = 24 * 60 * 60 * 1000

/** Everything known about one variant, already summed. */
export type PaybackVariantFacts = {
  variantId: string
  productId: string
  title: string
  /** The variant's cost now; null when never set. */
  costPaise: number | null
  /** Units received on purchase order lines. */
  receivedUnits: number
  /** Σ received × landed unit cost (goods cost where landed costing has not run). */
  receivedCostPaise: number
  /** Some received units had no landed cost yet, so their goods cost stood in. */
  receivedCostEstimated: boolean
  /** Units on counted (not draft, test or cancelled) orders, less any put back in stock. */
  soldUnits: number
  /** On hand across locations, never below zero. */
  onHand: number
  /** Allocated profit + cost of goods over every order (net of fees, delivery, packing, RTO). */
  backPaise: number
  profitPaise: number
  lastSoldAt: Date | null
}

export type PaybackStatus = 'paid' | 'slow' | 'noCost' | null

export type PaybackProductRow = {
  productId: string
  title: string
  bought: number
  sold: number
  left: number
  putInPaise: number
  backPaise: number
  profitPaise: number
  /** Back ÷ Put in; null when nothing was put in. */
  payback: number | null
  status: PaybackStatus
  /** Put in rests (partly) on the variant cost or on unlanded goods cost. */
  estimated: boolean
  /** Left × variant cost: cash still sitting in unsold stock. */
  unsoldPaise: number
  lastSoldAt: Date | null
  /** No variant has a cost: left out of the summary, shown with a No cost badge. */
  noCost: boolean
  /** Profit so far below 0 on a costed product: Selling at a loss, never Paid back. */
  loss: boolean
}

/** The four tiles across the top, over every product. */
export type PaybackSummary = {
  investedPaise: number
  backPaise: number
  payback: number | null
  paidBack: boolean
  unsoldStockPaise: number
  products: number
  paidProducts: number
  slowProducts: number
  /** Costed products whose Profit so far is below 0. */
  lossProducts: number
  estimatedProducts: number
  /** Products with no cost at all, left out of every total above. */
  noCostProducts: number
}

type VariantPayback = { putInPaise: number; estimated: boolean }

/** Bought on a purchase order or given a cost; anything else has no Put in to weigh against. */
export const variantHasCost = (v: PaybackVariantFacts) =>
  v.receivedUnits > 0 || (v.costPaise ?? 0) > 0

const isActive = (v: PaybackVariantFacts) =>
  v.receivedUnits > 0 || v.soldUnits > 0 || v.onHand > 0 || v.backPaise !== 0

/** One variant's Put in: its purchase orders, else (sold + on hand) at its cost. */
export function variantPutIn(v: PaybackVariantFacts): VariantPayback {
  if (v.receivedUnits > 0) {
    return { putInPaise: v.receivedCostPaise, estimated: v.receivedCostEstimated }
  }
  const units = v.soldUnits + v.onHand
  if (units <= 0) return { putInPaise: 0, estimated: false }
  return { putInPaise: units * (v.costPaise ?? 0), estimated: true }
}

export function paybackStatus(
  row: Pick<PaybackProductRow, 'payback' | 'left' | 'lastSoldAt' | 'profitPaise'>,
  now: Date,
): PaybackStatus {
  if (row.payback !== null && row.payback >= 1 && row.profitPaise >= 0) return 'paid'
  const slowSince = now.getTime() - SLOW_AFTER_DAYS * DAY_MS
  if (row.left > 0 && (row.lastSoldAt === null || row.lastSoldAt.getTime() < slowSince)) {
    return 'slow'
  }
  return null
}

const later = (a: Date | null, b: Date | null) => (!a ? b : !b ? a : a > b ? a : b)

/** One row per product, most money put in first, and the whole-business summary. */
export function productPayback(
  variants: readonly PaybackVariantFacts[],
  now: Date,
): { rows: PaybackProductRow[]; summary: PaybackSummary } {
  const byProduct = new Map<string, PaybackProductRow>()
  const costed = new Set<string>()
  for (const v of variants) if (isActive(v) && variantHasCost(v)) costed.add(v.productId)
  for (const v of variants) {
    const put = variantPutIn(v)
    const counts = variantHasCost(v) || !costed.has(v.productId)
    const row = byProduct.get(v.productId) ?? {
      productId: v.productId,
      title: v.title,
      bought: 0,
      sold: 0,
      left: 0,
      putInPaise: 0,
      backPaise: 0,
      profitPaise: 0,
      payback: null,
      status: null,
      estimated: false,
      unsoldPaise: 0,
      lastSoldAt: null,
      noCost: !costed.has(v.productId),
      loss: false,
    }
    row.bought += v.receivedUnits
    row.sold += v.soldUnits
    row.left += Math.max(0, v.onHand)
    row.lastSoldAt = later(row.lastSoldAt, v.lastSoldAt)
    byProduct.set(v.productId, row)
    // A no-cost variant of a product that has costed ones: units only, money left out.
    if (!counts) {
      row.estimated ||= isActive(v)
      continue
    }
    row.putInPaise += put.putInPaise
    row.backPaise += v.backPaise
    row.profitPaise += v.profitPaise
    row.estimated ||= put.estimated && !row.noCost
    row.unsoldPaise += Math.max(0, v.onHand) * (v.costPaise ?? 0)
  }
  const rows = [...byProduct.values()]
    .filter((r) => r.bought > 0 || r.sold > 0 || r.left > 0 || r.backPaise !== 0)
    .map((r) => {
      if (r.noCost) return { ...r, payback: null, status: 'noCost' as const }
      const payback = r.putInPaise > 0 ? r.backPaise / r.putInPaise : null
      const status = paybackStatus({ ...r, payback }, now)
      return { ...r, payback, status, loss: r.profitPaise < 0 }
    })
    .sort((a, b) => b.putInPaise - a.putInPaise || a.title.localeCompare(b.title))
  const counted = rows.filter((r) => !r.noCost)
  const investedPaise = counted.reduce((n, r) => n + r.putInPaise, 0)
  const backPaise = counted.reduce((n, r) => n + r.backPaise, 0)
  const payback = investedPaise > 0 ? backPaise / investedPaise : null
  return {
    rows,
    summary: {
      investedPaise,
      backPaise,
      payback,
      paidBack: payback !== null && payback >= 1,
      unsoldStockPaise: counted.reduce((n, r) => n + r.unsoldPaise, 0),
      products: counted.length,
      paidProducts: rows.filter((r) => r.status === 'paid').length,
      slowProducts: rows.filter((r) => r.status === 'slow').length,
      lossProducts: rows.filter((r) => r.loss).length,
      estimatedProducts: rows.filter((r) => r.estimated).length,
      noCostProducts: rows.length - counted.length,
    },
  }
}
