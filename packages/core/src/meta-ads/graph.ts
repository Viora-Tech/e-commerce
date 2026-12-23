/** SOURCE OF TRUTH: Meta Marketing API reads for Ads results — WHAT: the ad accounts a token may read, daily ad-level insights and campaign settings, and how each Meta row maps to ours / WHY: `ads_read` only and GET only, through the same signed `graph()` the catalog sync uses, so tests mock `fetch` once and nothing can change an ad or a budget */
import { graph, type MetaApp } from '../sales-channels/providers'

/** An ad account the token can read (`/me/adaccounts`). */
export type MetaAdAccount = { id: string; name: string; currency: string; timezone: string }

/** One ad on one day, mapped to our columns (spend in the account currency's minor unit). */
export type InsightRow = {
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

export type MetaCampaignRow = {
  campaignId: string
  name: string
  status: string
  dailyBudgetMinor: number | null
  objective: string | null
  startedAt: Date | null
}

type Paged<T> = { data?: T[]; paging?: { next?: string; cursors?: { after?: string } } }

/** Meta's action list entry; with `action_attribution_windows` each window is its own key. */
type ActionStat = { action_type?: string; value?: string; '7d_click'?: string }

/** As Meta answers `/act_<id>/insights?level=ad&time_increment=1`. */
export type MetaInsight = {
  date_start?: string
  campaign_id?: string
  campaign_name?: string
  adset_id?: string
  adset_name?: string
  ad_id?: string
  ad_name?: string
  spend?: string
  clicks?: string
  inline_link_clicks?: string
  actions?: ActionStat[]
}

type MetaCampaign = {
  id?: string
  name?: string
  effective_status?: string
  daily_budget?: string
  objective?: string
  start_time?: string
}

/** A purchase as Meta names it; the first one present wins, so one purchase never counts twice. */
const PURCHASE_TYPES = ['omni_purchase', 'offsite_conversion.fb_pixel_purchase', 'purchase']

/** Insights fields we read: spend, clicks and purchases per ad. Never reach, views or creative. */
const INSIGHT_FIELDS = [
  'campaign_id',
  'campaign_name',
  'adset_id',
  'adset_name',
  'ad_id',
  'ad_name',
  'spend',
  'clicks',
  'inline_link_clicks',
  'actions',
].join(',')

/** At most this many pages of 500 rows per read, so a runaway answer cannot loop forever. */
const MAX_PAGES = 40

const int = (v: string | undefined) => {
  const n = Number.parseInt(v ?? '', 10)
  return Number.isFinite(n) && n > 0 ? n : 0
}

/** "123.45" (major units) → 12345 minor units. */
export const toMinor = (v: string | undefined) => {
  const n = Number.parseFloat(v ?? '')
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : 0
}

/** Meta's 7-day-click purchase count for one ad and day (the window our own orders use). */
export function purchasesOf(actions: ActionStat[] | undefined): number {
  for (const type of PURCHASE_TYPES) {
    const a = actions?.find((x) => x.action_type === type)
    if (a) return int(a['7d_click'] ?? a.value)
  }
  return 0
}

/** One Meta insight row → ours; null for a row without an ad or a date. */
export function mapInsight(r: MetaInsight): InsightRow | null {
  if (!r.ad_id || !r.date_start) return null
  return {
    day: r.date_start,
    campaignId: r.campaign_id ?? '',
    campaignName: r.campaign_name ?? '',
    adsetId: r.adset_id ?? '',
    adsetName: r.adset_name ?? '',
    adId: r.ad_id,
    adName: r.ad_name ?? '',
    spendMinor: toMinor(r.spend),
    clicks: int(r.clicks),
    linkClicks: int(r.inline_link_clicks),
    metaPurchases: purchasesOf(r.actions),
  }
}

export function mapCampaign(c: MetaCampaign): MetaCampaignRow | null {
  if (!c.id) return null
  const started = c.start_time ? new Date(c.start_time) : null
  return {
    campaignId: c.id,
    name: c.name ?? '',
    status: c.effective_status ?? '',
    // Meta gives budgets in the minor unit already ("30000" is ₹300).
    dailyBudgetMinor: c.daily_budget ? int(c.daily_budget) || null : null,
    objective: c.objective ?? null,
    startedAt: started && !Number.isNaN(started.getTime()) ? started : null,
  }
}

/** Every page of a Graph list, following `paging.cursors.after`. */
async function readAll<T>(
  fetchImpl: typeof fetch,
  app: MetaApp,
  token: string,
  path: string,
): Promise<T[]> {
  const out: T[] = []
  let after: string | undefined
  for (let page = 0; page < MAX_PAGES; page++) {
    const sep = path.includes('?') ? '&' : '?'
    const url = after ? `${path}${sep}after=${encodeURIComponent(after)}` : path
    const r = await graph<Paged<T>>(fetchImpl, app, token, url)
    out.push(...(r.data ?? []))
    after = r.paging?.next ? r.paging.cursors?.after : undefined
    if (!after) break
  }
  return out
}

/** The ad accounts this token may read. */
export async function listAdAccounts(
  fetchImpl: typeof fetch,
  app: MetaApp,
  token: string,
): Promise<MetaAdAccount[]> {
  const rows = await readAll<{
    id?: string
    name?: string
    currency?: string
    timezone_name?: string
  }>(fetchImpl, app, token, '/me/adaccounts?fields=id,name,currency,timezone_name&limit=100')
  return rows
    .filter((a): a is typeof a & { id: string } => Boolean(a.id))
    .map((a) => ({
      id: a.id,
      name: a.name ?? a.id,
      currency: a.currency ?? 'INR',
      timezone: a.timezone_name ?? 'Asia/Kolkata',
    }))
}

/**
 * Daily ad-level insights from `since` to `until` (both `YYYY-MM-DD`, the ad account's days).
 * Purchases use the 7-day click window only, as our own orders do; views never count.
 */
export async function fetchInsights(
  fetchImpl: typeof fetch,
  app: MetaApp,
  token: string,
  adAccountId: string,
  range: { since: string; until: string },
): Promise<InsightRow[]> {
  const q = new URLSearchParams({
    level: 'ad',
    fields: INSIGHT_FIELDS,
    time_range: JSON.stringify(range),
    time_increment: '1',
    action_attribution_windows: JSON.stringify(['7d_click']),
    limit: '500',
  })
  const rows = await readAll<MetaInsight>(fetchImpl, app, token, `/${adAccountId}/insights?${q}`)
  return rows.map(mapInsight).filter((r): r is InsightRow => r !== null)
}

/** Every campaign's status, daily budget and goal. */
export async function fetchCampaigns(
  fetchImpl: typeof fetch,
  app: MetaApp,
  token: string,
  adAccountId: string,
): Promise<MetaCampaignRow[]> {
  const q = new URLSearchParams({
    fields: 'id,name,effective_status,daily_budget,objective,start_time',
    limit: '200',
  })
  const rows = await readAll<MetaCampaign>(fetchImpl, app, token, `/${adAccountId}/campaigns?${q}`)
  return rows.map(mapCampaign).filter((r): r is MetaCampaignRow => r !== null)
}
