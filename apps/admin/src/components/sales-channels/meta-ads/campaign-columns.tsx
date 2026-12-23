import type { CampaignSummary } from '@commerce/core'
import StatusChip from '@/components/layout/status-chip'
import type { ResourceColumnSpec } from '@/components/table/resource-table'
import type { metaAdsContent } from '@/data/meta-ads'
import type { Formatters } from '@/lib/format'
import { campaignStatus, HINT_TONE, perRupeeText } from '@/lib/meta-ads'

type Copy = typeof metaAdsContent

const STATUS_TONE = { active: 'success', paused: 'neutral', other: 'neutral' } as const

/** Figma 1428:25606: campaign, status, daily budget, spend, clicks, orders, sales, per ₹1, cost per order, hint. */
export function campaignColumns(copy: Copy, f: Formatters): ResourceColumnSpec<CampaignSummary>[] {
  const c = copy.campaigns
  const money = (v: number | null) => (v === null ? copy.none : f.moneyWhole(v))
  const num = (
    id: string,
    title: string,
    value: (r: CampaignSummary) => number | null,
    show: (r: CampaignSummary) => string,
  ) => ({
    id,
    title,
    align: 'end' as const,
    minWidth: 6,
    sortValue: (r: CampaignSummary) => value(r) ?? -1,
    render: (r: CampaignSummary) => <span className="tabular-nums">{show(r)}</span>,
  })
  return [
    {
      id: 'campaign',
      title: c.columns.campaign,
      hideable: false,
      minWidth: 14,
      sortValue: (r) => r.name.toLowerCase(),
      render: (r) => (
        <span className="flex min-w-0 flex-col text-left">
          <span className="truncate font-medium text-ink-strong">{r.name}</span>
          <span className="truncate text-caption text-muted-foreground">{c.ads(r.ads)}</span>
        </span>
      ),
    },
    {
      id: 'status',
      title: c.columns.status,
      minWidth: 6,
      render: (r) => {
        const s = campaignStatus(r.status)
        return <StatusChip tone={STATUS_TONE[s]}>{c.status[s]}</StatusChip>
      },
    },
    num(
      'budget',
      c.columns.budget,
      (r) => r.dailyBudgetPaise,
      (r) => money(r.dailyBudgetPaise),
    ),
    num(
      'spend',
      c.columns.spend,
      (r) => r.figures.spendWithGstPaise,
      (r) => money(r.figures.spendWithGstPaise),
    ),
    num(
      'clicks',
      c.columns.clicks,
      (r) => r.figures.clicks,
      (r) => f.number(r.figures.clicks),
    ),
    num(
      'orders',
      c.columns.orders,
      (r) => r.figures.orders,
      (r) => f.number(r.figures.orders),
    ),
    num(
      'sales',
      c.columns.sales,
      (r) => r.figures.salesPaise,
      (r) => money(r.figures.salesPaise),
    ),
    num(
      'per-rupee',
      c.columns.perRupee,
      (r) => r.figures.returnPerRupee,
      (r) => perRupeeText(r.figures.returnPerRupee, f.money, copy.none),
    ),
    num(
      'cost',
      c.columns.costPerOrder,
      (r) => r.figures.costPerOrderPaise,
      (r) => money(r.figures.costPerOrderPaise),
    ),
    {
      id: 'hint',
      title: c.columns.hint,
      minWidth: 6,
      render: (r) => <StatusChip tone={HINT_TONE[r.hint]}>{copy.hints.badge[r.hint]}</StatusChip>,
    },
  ]
}
