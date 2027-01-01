'use client'

import type { CampaignDetail } from '@commerce/core'
import DataCard from '@/components/layout/data-card'
import KeyValueList from '@/components/layout/key-value-list'
import { metaAdsContent } from '@/data/meta-ads'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { campaignStatus } from '@/lib/meta-ads'

type CampaignAboutCardProps = { detail: CampaignDetail }

/** "About this campaign": goal, status, budget, start, and Meta's count beside our real orders. */
export default function CampaignAboutCard({ detail }: CampaignAboutCardProps) {
  // Hooks
  const copy = useCopy(metaAdsContent)
  const f = useFormat()

  // Render logic
  const d = copy.detail
  const { campaign, leftOut } = detail
  const goals = d.goal as Record<string, string>
  const notCounted = (['cancelled', 'rto', 'refunded', 'outside_window'] as const)
    .filter((k) => leftOut[k] > 0)
    .map((k) => d.leftOut[k](leftOut[k]))
    .join(' · ')
  const ours = campaign.figures.orders + campaign.figures.pendingOrders

  return (
    <DataCard title={d.about}>
      <KeyValueList
        variant="grid"
        rows={[
          {
            label: d.aboutRows.goal,
            value: goals[campaign.objective ?? ''] ?? campaign.objective ?? '',
          },
          {
            label: d.aboutRows.status,
            value: copy.campaigns.status[campaignStatus(campaign.status)],
          },
          {
            label: d.aboutRows.budget,
            value: campaign.dailyBudgetPaise
              ? copy.campaigns.perDay(f.moneyWhole(campaign.dailyBudgetPaise))
              : copy.hints.budgetOnAdSets,
          },
          {
            label: d.aboutRows.started,
            value: campaign.startedAt ? f.date(campaign.startedAt) : '',
            hidden: !campaign.startedAt,
          },
          { label: d.aboutRows.metaCounted, value: d.purchases(campaign.figures.metaPurchases) },
          { label: d.aboutRows.ours, value: d.ordersCount(ours) },
          { label: d.aboutRows.notCounted, value: notCounted || d.nothingLeftOut, tone: 'muted' },
        ]}
      />
    </DataCard>
  )
}
