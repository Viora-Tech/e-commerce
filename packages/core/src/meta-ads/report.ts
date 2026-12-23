/** SOURCE OF TRUTH: Ads results pages' data — WHAT: where the store stands (waiting for Meta, connect, pick an account, ready), the overview and campaign list figures, and one campaign's ad sets, ads and orders / WHY: the admin router calls these; numbers come from our copy of Meta's rows and our own orders, never a live Meta call */
import { dayKey } from '@commerce/dates'
import {
  channelConnection,
  type MetaAdAccountChoice,
  metaAdsAccount,
  metaAdsCampaign,
  metaAdsInsight,
} from '@commerce/db'
import { and, eq, gte, lte } from 'drizzle-orm'
import type { StoreContext } from '../context'
import type { ExcludedReason } from './attribution'
import { eachDay, previousRange, shiftDay } from './days'
import { HINT_DAYS } from './math'
import { type DayRange, loadAdOrders } from './orders'
import {
  type AdDayRow,
  type AdFigures,
  type CampaignSetting,
  type CampaignSummary,
  campaignSummaries,
  dailySeries,
  figuresOf,
  leftOut,
  type MatchedOrder,
  matchOrders,
  namesOf,
} from './report-build'

const ZONE = 'Asia/Kolkata'

export type AdsAccountInfo = {
  name: string | null
  id: string | null
  currency: string | null
  status: 'pick_account' | 'connected' | 'error' | 'expired'
  lastSyncAt: Date | null
  lastSyncError: string | null
}

/** Where the store stands with Ads results; decides which screen the page shows. */
export type AdsPageState =
  | { kind: 'waiting'; askedOn: string | null }
  | {
      kind: 'connect'
      catalogSince: Date | null
      catalogName: string | null
      choices: MetaAdAccountChoice[]
    }
  | { kind: 'ready'; account: AdsAccountInfo }

/**
 * Waiting until Meta allowed `ads_read` (`readOn` false); then Connect (step 2 Allow, step 3
 * pick an account) until an ad account is picked; then ready (with an error or expired bar when
 * the last sync failed).
 */
export async function loadAdsPageState(
  ctx: StoreContext,
  env: { readOn: boolean; askedOn: string | null },
): Promise<AdsPageState> {
  if (!env.readOn) return { kind: 'waiting', askedOn: env.askedOn }
  const [account] = await ctx.tx
    .select()
    .from(metaAdsAccount)
    .where(eq(metaAdsAccount.storeId, ctx.storeId))
  if (account?.adAccountId && account.status !== 'pick_account')
    return {
      kind: 'ready',
      account: {
        name: account.adAccountName,
        id: account.adAccountId,
        currency: account.currency,
        status: account.status,
        lastSyncAt: account.lastSyncAt,
        lastSyncError: account.lastSyncError,
      },
    }
  const [catalog] = await ctx.tx
    .select({ at: channelConnection.createdAt, name: channelConnection.accountName })
    .from(channelConnection)
    .where(and(eq(channelConnection.storeId, ctx.storeId), eq(channelConnection.provider, 'meta')))
  return {
    kind: 'connect',
    catalogSince: catalog?.at ?? null,
    catalogName: catalog?.name ?? null,
    choices: account?.choices ?? [],
  }
}

async function loadAdRows(ctx: StoreContext, range: DayRange): Promise<AdDayRow[]> {
  return ctx.tx
    .select({
      day: metaAdsInsight.day,
      campaignId: metaAdsInsight.campaignId,
      campaignName: metaAdsInsight.campaignName,
      adsetId: metaAdsInsight.adsetId,
      adsetName: metaAdsInsight.adsetName,
      adId: metaAdsInsight.adId,
      adName: metaAdsInsight.adName,
      spendMinor: metaAdsInsight.spendMinor,
      clicks: metaAdsInsight.clicks,
      linkClicks: metaAdsInsight.linkClicks,
      metaPurchases: metaAdsInsight.metaPurchases,
    })
    .from(metaAdsInsight)
    .where(
      and(
        eq(metaAdsInsight.storeId, ctx.storeId),
        gte(metaAdsInsight.day, range.from),
        lte(metaAdsInsight.day, range.to),
      ),
    )
}

async function loadCampaignSettings(ctx: StoreContext): Promise<CampaignSetting[]> {
  return ctx.tx
    .select({
      campaignId: metaAdsCampaign.campaignId,
      name: metaAdsCampaign.name,
      status: metaAdsCampaign.status,
      dailyBudgetMinor: metaAdsCampaign.dailyBudgetMinor,
      objective: metaAdsCampaign.objective,
      startedAt: metaAdsCampaign.startedAt,
    })
    .from(metaAdsCampaign)
    .where(eq(metaAdsCampaign.storeId, ctx.storeId))
}

const inDays = (r: DayRange) => (day: string) => day >= r.from && day <= r.to
const dayOf = (at: Date) => dayKey(at, ZONE)

/** Everything the three ranges need (range, period before, last 7 days), read once. */
async function loadWindow(ctx: StoreContext, range: DayRange, now: Date) {
  const previous = previousRange(range)
  const today = dayKey(now, ZONE)
  const hint = { from: shiftDay(today, -(HINT_DAYS - 1)), to: today }
  const span = {
    from: [previous.from, hint.from].sort()[0] as string,
    to: [range.to, today].sort().at(-1) as string,
  }
  const [rows, orders, campaigns] = await Promise.all([
    loadAdRows(ctx, span),
    loadAdOrders(ctx, span, ZONE),
    loadCampaignSettings(ctx),
  ])
  const matched = matchOrders(orders, namesOf(rows, campaigns))
  const pick = (r: DayRange) => ({
    rows: rows.filter((x) => inDays(r)(x.day)),
    orders: matched.filter((o) => inDays(r)(dayOf(o.placedAt))),
  })
  return { previous, campaigns, now: pick(range), before: pick(previous), hint: pick(hint) }
}

export type AdsReport = {
  range: DayRange
  previous: DayRange
  totals: AdFigures
  before: AdFigures
  series: { day: string; salesPaise: number; spendWithGstPaise: number }[]
  campaigns: CampaignSummary[]
  /** Orders from a Meta ad whose tags named no campaign we know. */
  unmatched: AdFigures
  leftOut: Record<ExcludedReason, number>
}

/** The overview and the campaign list: totals against the period before, by day and campaign. */
export async function loadAdsReport(
  ctx: StoreContext,
  range: DayRange,
  now = new Date(),
): Promise<AdsReport> {
  const w = await loadWindow(ctx, range, now)
  return {
    range,
    previous: w.previous,
    totals: figuresOf(w.now.rows, w.now.orders),
    before: figuresOf(w.before.rows, w.before.orders),
    series: dailySeries(eachDay(range.from, range.to), w.now.rows, w.now.orders, dayOf),
    campaigns: campaignSummaries({
      rows: w.now.rows,
      orders: w.now.orders,
      hintRows: w.hint.rows,
      hintOrders: w.hint.orders,
      campaigns: w.campaigns,
    }),
    unmatched: figuresOf(
      [],
      w.now.orders.filter((o) => !o.campaignId),
    ),
    leftOut: leftOut(w.now.orders),
  }
}

export type AdsGroupRow = { id: string; name: string; parent: string; figures: AdFigures }

export type AdsOrderRow = Pick<
  MatchedOrder,
  | 'id'
  | 'number'
  | 'placedAt'
  | 'clickedAt'
  | 'customerName'
  | 'paymentMethod'
  | 'state'
  | 'reason'
  | 'netPaise'
  | 'pendingPaise'
  | 'totalPaise'
> & { adName: string | null }

export type CampaignDetail = {
  campaign: CampaignSummary
  before: AdFigures
  adsets: AdsGroupRow[]
  ads: AdsGroupRow[]
  orders: AdsOrderRow[]
  leftOut: Record<ExcludedReason, number>
}

/** Rows grouped by `key`, each with its own figures, the biggest spender first. */
function groupBy(rows: AdDayRow[], orders: MatchedOrder[], key: 'adsetId' | 'adId'): AdsGroupRow[] {
  const ids = new Set([
    ...rows.map((r) => r[key]),
    ...orders.flatMap((o) => (o[key] ? [o[key] as string] : [])),
  ])
  return [...ids]
    .map((id) => {
      const mine = rows.filter((r) => r[key] === id)
      const first = mine[0]
      return {
        id,
        name: (key === 'adId' ? first?.adName : first?.adsetName) || id,
        parent: key === 'adId' ? (first?.adsetName ?? '') : '',
        figures: figuresOf(
          mine,
          orders.filter((o) => o[key] === id),
        ),
      }
    })
    .sort((a, b) => b.figures.spendPaise - a.figures.spendPaise)
}

/** One campaign: its figures, its ad sets, then its ads, and the orders it brought. */
export async function loadCampaignDetail(
  ctx: StoreContext,
  campaignId: string,
  range: DayRange,
  now = new Date(),
): Promise<CampaignDetail | null> {
  const w = await loadWindow(ctx, range, now)
  const rows = w.now.rows.filter((r) => r.campaignId === campaignId)
  const orders = w.now.orders.filter((o) => o.campaignId === campaignId)
  const [campaign] = campaignSummaries({
    rows,
    orders,
    hintRows: w.hint.rows.filter((r) => r.campaignId === campaignId),
    hintOrders: w.hint.orders.filter((o) => o.campaignId === campaignId),
    campaigns: w.campaigns.filter((c) => c.campaignId === campaignId),
  })
  if (!campaign) return null
  const adNames = new Map(w.now.rows.map((r) => [r.adId, r.adName]))
  return {
    campaign,
    before: figuresOf(
      w.before.rows.filter((r) => r.campaignId === campaignId),
      w.before.orders.filter((o) => o.campaignId === campaignId),
    ),
    adsets: groupBy(rows, orders, 'adsetId'),
    ads: groupBy(rows, orders, 'adId'),
    orders: orders
      .sort((a, b) => b.placedAt.getTime() - a.placedAt.getTime())
      .map((o) => ({
        id: o.id,
        number: o.number,
        placedAt: o.placedAt,
        clickedAt: o.clickedAt,
        customerName: o.customerName,
        paymentMethod: o.paymentMethod,
        state: o.state,
        reason: o.reason,
        netPaise: o.netPaise,
        pendingPaise: o.pendingPaise,
        totalPaise: o.totalPaise,
        adName: (o.adId ? adNames.get(o.adId) : null) ?? o.ad,
      })),
    leftOut: leftOut(orders),
  }
}
