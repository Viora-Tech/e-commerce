'use client'

import { ExternalLink, Megaphone } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import LoadFailedState from '@/components/apps/shared/load-failed-state'
import DataCardSkeleton from '@/components/layout/data-card-skeleton'
import EmptyState from '@/components/layout/empty-state'
import PageBody from '@/components/layout/page-body'
import PageHeader from '@/components/layout/page-header'
import StatStrip from '@/components/layout/stat-strip'
import StatusChip from '@/components/layout/status-chip'
import { metaAdsContent } from '@/data/meta-ads'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import { adsManagerUrl, campaignStatus, withRange } from '@/lib/meta-ads'
import { routes } from '@/lib/routes'
import AdsGroupTable from './ads-group-table'
import AdsRangeBar from './ads-range-bar'
import AdsTiles from './ads-tiles'
import CampaignAboutCard from './campaign-about-card'
import CampaignHintCard from './campaign-hint-card'
import CampaignOrdersCard from './campaign-orders-card'
import { useAdsRange } from './use-ads-range'

type MetaAdsCampaignPageProps = { campaignId: string }

/** Figma 1428:25881: one campaign's figures, its ad sets, then its ads, its orders, the hint. */
export default function MetaAdsCampaignPage({ campaignId }: MetaAdsCampaignPageProps) {
  // Hooks
  const copy = useCopy(metaAdsContent)
  const f = useFormat()
  const [range, setRange] = useAdsRange()
  const { data, failed, notFound, retry } = useLoad(
    () => api.metaAds.campaign({ campaignId, range: { from: range.from, to: range.to } }),
    [campaignId, range.from, range.to],
  )

  // Render logic
  const d = copy.detail
  const back = {
    label: d.back,
    href: `${routes.salesChannels.metaAdsCampaigns()}${withRange('', range)}`,
  }
  const managerHref = adsManagerUrl(null, campaignId)
  const rangeBar = (
    <AdsRangeBar
      range={range}
      onChange={setRange}
      hideCompare
      end={
        <Button
          variant="outline"
          size="sm"
          nativeButton={false}
          render={<a href={managerHref} target="_blank" rel="noreferrer" />}
        >
          <ExternalLink data-icon="inline-start" />
          {copy.openInAdsManager}
        </Button>
      }
    />
  )

  // Early returns
  if (!data) {
    return (
      <PageBody width="detail">
        <PageHeader title={d.back} back={back} />
        {rangeBar}
        {notFound ? (
          <EmptyState variant="page" icon={Megaphone} heading={d.notFound} />
        ) : failed ? (
          <LoadFailedState size="page" heading={copy.loadFailed} failed={failed} onRetry={retry} />
        ) : (
          <>
            <StatStrip tiles={[]} loading placeholders={5} />
            <DataCardSkeleton fields={0} lines={5} />
          </>
        )}
      </PageBody>
    )
  }

  const c = data.campaign
  const status = campaignStatus(c.status)
  const goals = d.goal as Record<string, string>
  const goal = c.objective ? (goals[c.objective] ?? d.goal.other) : null
  const subtitle = [
    copy.campaigns.status[status],
    c.dailyBudgetPaise ? copy.campaigns.perDay(f.moneyWhole(c.dailyBudgetPaise)) : null,
    goal,
    c.startedAt ? d.running(f.date(c.startedAt)) : null,
  ]
    .filter(Boolean)
    .join(' · ')

  return (
    <PageBody width="detail">
      <PageHeader
        title={c.name}
        subtitle={subtitle}
        back={back}
        lead={{ kind: 'icon', node: <Megaphone /> }}
        badges={
          <>
            <StatusChip tone={status === 'active' ? 'success' : 'neutral'}>
              {copy.campaigns.status[status]}
            </StatusChip>
            {goal ? <StatusChip tone="neutral">{goal}</StatusChip> : null}
          </>
        }
      />
      {rangeBar}
      <AdsTiles
        now={c.figures}
        before={data.before}
        dailyBudgetPaise={c.dailyBudgetPaise}
        campaign
      />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_23rem]">
        <div className="flex min-w-0 flex-col gap-6 *:h-auto">
          <AdsGroupTable title={d.adSets} nameTitle={d.columns.adSet} rows={data.adsets} />
          <AdsGroupTable title={d.ads} nameTitle={d.columns.ad} rows={data.ads} />
          <CampaignOrdersCard orders={data.orders} />
        </div>
        <div className="flex flex-col gap-6 *:h-auto">
          <CampaignHintCard campaign={c} adsManagerHref={managerHref} />
          <CampaignAboutCard detail={data} />
        </div>
      </div>
    </PageBody>
  )
}
