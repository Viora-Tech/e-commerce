/** SOURCE OF TRUTH: Ads results figures — WHAT: turns Meta's copied ad rows and our ad-click orders into the figures each page shows (spend with GST, sales after refunds, return per ₹1, cost per order, hints) per campaign, ad set and ad / WHY: pure, so the counting rules are tested without a database or Meta */
import {
  type AdMatch,
  type AdNames,
  type AdOrderRow,
  type ClassifiedAdOrder,
  classifyAdOrder,
  type ExcludedReason,
  matchCampaign,
} from './attribution'
import {
  type BudgetHint,
  budgetHint,
  costPerOrder,
  returnPerRupee,
  suggestedBudget,
  withGst,
} from './math'

/** One ad on one day, as `meta_ads_insight` holds it. */
export type AdDayRow = {
  day: string
  campaignId: string
  campaignName: string
  adsetId: string
  adsetName: string
  adId: string
  adName: string
  spendMinor: number
  clicks: number
  linkClicks: number
  metaPurchases: number
}

/** A campaign's settings as `meta_ads_campaign` holds them. */
export type CampaignSetting = {
  campaignId: string
  name: string
  status: string
  dailyBudgetMinor: number | null
  objective: string | null
  startedAt: Date | null
}

export type AdFigures = {
  /** As Meta billed it, before GST (shown as the small note). */
  spendPaise: number
  /** What the merchant really pays: spend × 1.18. Every ratio uses this. */
  spendWithGstPaise: number
  salesPaise: number
  orders: number
  /** Cash on delivery (or unpaid) orders not delivered or paid yet. */
  pendingOrders: number
  pendingPaise: number
  clicks: number
  linkClicks: number
  metaPurchases: number
  returnPerRupee: number | null
  costPerOrderPaise: number | null
}

/** An order with where it stands and which campaign, ad set and ad it came from. */
export type MatchedOrder = AdOrderRow & ClassifiedAdOrder & AdMatch

const EMPTY = {
  spendPaise: 0,
  salesPaise: 0,
  orders: 0,
  pendingOrders: 0,
  pendingPaise: 0,
  clicks: 0,
  linkClicks: 0,
  metaPurchases: 0,
}

/** Sums ad rows and orders into one set of figures. */
export function figuresOf(rows: AdDayRow[], orders: MatchedOrder[]): AdFigures {
  const f = { ...EMPTY }
  for (const r of rows) {
    f.spendPaise += r.spendMinor
    f.clicks += r.clicks
    f.linkClicks += r.linkClicks
    f.metaPurchases += r.metaPurchases
  }
  for (const o of orders) {
    if (o.state === 'sale') {
      f.orders += 1
      f.salesPaise += o.netPaise
    } else if (o.state === 'pending') {
      f.pendingOrders += 1
      f.pendingPaise += o.pendingPaise
    }
  }
  const spendWithGstPaise = withGst(f.spendPaise)
  return {
    ...f,
    spendWithGstPaise,
    returnPerRupee: returnPerRupee(f.salesPaise, spendWithGstPaise),
    costPerOrderPaise: costPerOrder(spendWithGstPaise, f.orders),
  }
}

/** The ids and names the ads' link tags may carry, from the copied rows and campaigns. */
export function namesOf(rows: AdDayRow[], campaigns: CampaignSetting[]): AdNames {
  const c = new Map<string, string>()
  const s = new Map<string, { name: string; campaignId: string }>()
  const a = new Map<string, { name: string; adsetId: string; campaignId: string }>()
  for (const k of campaigns) c.set(k.campaignId, k.name)
  for (const r of rows) {
    if (!c.has(r.campaignId)) c.set(r.campaignId, r.campaignName)
    s.set(r.adsetId, { name: r.adsetName, campaignId: r.campaignId })
    a.set(r.adId, { name: r.adName, adsetId: r.adsetId, campaignId: r.campaignId })
  }
  return {
    campaigns: [...c].map(([id, name]) => ({ id, name })),
    adsets: [...s].map(([id, v]) => ({ id, ...v })),
    ads: [...a].map(([id, v]) => ({ id, ...v })),
  }
}

/** Every order classified and matched to its campaign, ad set and ad. */
export function matchOrders(orders: AdOrderRow[], names: AdNames): MatchedOrder[] {
  return orders.map((o) => ({ ...o, ...classifyAdOrder(o), ...matchCampaign(o, names) }))
}

/** How many orders were left out, and why ("Not counted: 1 cancelled · 1 sent back"). */
export function leftOut(orders: MatchedOrder[]): Record<ExcludedReason, number> {
  const out: Record<ExcludedReason, number> = {
    cancelled: 0,
    rto: 0,
    outside_window: 0,
    refunded: 0,
  }
  for (const o of orders) if (o.reason) out[o.reason] += 1
  return out
}

export type CampaignSummary = {
  id: string
  name: string
  status: string
  dailyBudgetPaise: number | null
  objective: string | null
  startedAt: Date | null
  ads: number
  figures: AdFigures
  hint: BudgetHint
  /** The last 7 days the hint is read from. */
  hintFigures: { orders: number; returnPerRupee: number | null }
  suggestedBudgetPaise: number | null
}

/**
 * One summary per campaign that spent or sold in the range (or still runs), the biggest
 * spender first. The hint reads `hintRows` / `hintOrders` (the last 7 days), never the range.
 */
export function campaignSummaries(input: {
  rows: AdDayRow[]
  orders: MatchedOrder[]
  hintRows: AdDayRow[]
  hintOrders: MatchedOrder[]
  campaigns: CampaignSetting[]
}): CampaignSummary[] {
  const settings = new Map(input.campaigns.map((c) => [c.campaignId, c]))
  const ids = new Set<string>([
    ...input.rows.map((r) => r.campaignId),
    ...input.orders.flatMap((o) => (o.campaignId ? [o.campaignId] : [])),
    ...input.campaigns.filter((c) => c.status === 'ACTIVE').map((c) => c.campaignId),
  ])
  const out: CampaignSummary[] = []
  for (const id of ids) {
    const rows = input.rows.filter((r) => r.campaignId === id)
    const figures = figuresOf(
      rows,
      input.orders.filter((o) => o.campaignId === id),
    )
    const recent = figuresOf(
      input.hintRows.filter((r) => r.campaignId === id),
      input.hintOrders.filter((o) => o.campaignId === id),
    )
    const hint = budgetHint({
      orders: recent.orders,
      salesPaise: recent.salesPaise,
      spendWithGstPaise: recent.spendWithGstPaise,
    })
    const s = settings.get(id)
    const dailyBudgetPaise = s?.dailyBudgetMinor ?? null
    out.push({
      id,
      name: s?.name || rows[0]?.campaignName || id,
      status: s?.status ?? '',
      dailyBudgetPaise,
      objective: s?.objective ?? null,
      startedAt: s?.startedAt ?? null,
      ads: new Set(
        [...rows, ...input.hintRows.filter((r) => r.campaignId === id)].map((r) => r.adId),
      ).size,
      figures,
      hint,
      hintFigures: { orders: recent.orders, returnPerRupee: recent.returnPerRupee },
      suggestedBudgetPaise: suggestedBudget(hint, dailyBudgetPaise),
    })
  }
  return out.sort(
    (a, b) =>
      b.figures.spendPaise - a.figures.spendPaise || b.figures.salesPaise - a.figures.salesPaise,
  )
}

/** Sales from ads and spend with GST per day, every day of the range (empty days at 0). */
export function dailySeries(
  days: string[],
  rows: AdDayRow[],
  orders: MatchedOrder[],
  dayOf: (at: Date) => string,
): { day: string; salesPaise: number; spendWithGstPaise: number }[] {
  const spend = new Map<string, number>()
  const sales = new Map<string, number>()
  for (const r of rows) spend.set(r.day, (spend.get(r.day) ?? 0) + r.spendMinor)
  for (const o of orders)
    if (o.state === 'sale') {
      const d = dayOf(o.placedAt)
      sales.set(d, (sales.get(d) ?? 0) + o.netPaise)
    }
  return days.map((day) => ({
    day,
    salesPaise: sales.get(day) ?? 0,
    spendWithGstPaise: withGst(spend.get(day) ?? 0),
  }))
}
