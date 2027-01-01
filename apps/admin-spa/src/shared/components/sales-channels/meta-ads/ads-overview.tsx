'use client'

import type { AdsAccountInfo } from '@commerce/core'
import { ExternalLink, InfoIcon as Info } from '@commerce/ui/icons'
import { Alert, AlertDescription, AlertTitle } from '@commerce/ui/shadcn/alert'
import { Button } from '@commerce/ui/shadcn/button'
import { useState } from 'react'
import { toast } from 'sonner'
import LoadFailedState from '@/components/apps/shared/load-failed-state'
import ActionMenu from '@/components/layout/action-menu'
import ConfirmDialog from '@/components/layout/confirm-dialog'
import DataCardSkeleton from '@/components/layout/data-card-skeleton'
import PageHeader from '@/components/layout/page-header'
import StatStrip from '@/components/layout/stat-strip'
import { metaAdsContent } from '@/data/meta-ads'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import type { HomeRange } from '@/lib/home-range'
import { adsManagerUrl, withRange } from '@/lib/meta-ads'
import { routes } from '@/lib/routes'
import AdsChart from './ads-chart'
import AdsRangeBar from './ads-range-bar'
import AdsSyncBar from './ads-sync-bar'
import AdsTiles from './ads-tiles'
import BudgetHintsCard from './budget-hints-card'
import CampaignsCard from './campaigns-card'
import HowWeCountCard from './how-we-count-card'

type AdsOverviewProps = {
  account: AdsAccountInfo
  range: HomeRange
  onRange: (range: HomeRange) => void
  onReconnect: () => void
  onChanged: () => void
}

/** Figma 1428:25331: the connected overview (range, sync bar, tiles, chart, hints, campaigns). */
export default function AdsOverview({
  account,
  range,
  onRange,
  onReconnect,
  onChanged,
}: AdsOverviewProps) {
  // Hooks
  const copy = useCopy(metaAdsContent)
  const f = useFormat()
  const [syncing, setSyncing] = useState(false)
  const [disconnecting, setDisconnecting] = useState(false)
  const { data, failed, retry } = useLoad(
    () => api.metaAds.report({ from: range.from, to: range.to }),
    [range.from, range.to],
  )

  // Event handlers
  const handleSync = async () => {
    setSyncing(true)
    try {
      await api.metaAds.syncNow()
      toast.success(copy.sync.queued)
    } catch (err) {
      toast.error(errorText(err, copy.sync.failed))
    } finally {
      setSyncing(false)
    }
  }
  const handleDisconnect = async () => {
    try {
      await api.metaAds.disconnect()
      toast.success(copy.disconnectConfirm.done)
      setDisconnecting(false)
      onChanged()
    } catch (err) {
      toast.error(errorText(err, String(err)))
    }
  }

  // Render logic
  const rangeQuery = withRange('', range)
  const header = (
    <PageHeader
      title={copy.title}
      summary={copy.summary}
      actions={
        <>
          <ActionMenu
            label={copy.more}
            items={[
              {
                label: copy.menu.campaigns,
                href: `${routes.salesChannels.metaAdsCampaigns()}${rangeQuery}`,
              },
              { label: copy.menu.syncNow, onSelect: handleSync },
              {
                label: copy.menu.disconnect,
                onSelect: () => setDisconnecting(true),
                destructive: true,
              },
            ]}
          />
          <Button
            variant="secondary"
            nativeButton={false}
            render={<a href={adsManagerUrl(account.id)} target="_blank" rel="noreferrer" />}
          >
            <ExternalLink data-icon="inline-start" />
            {copy.openAdsManager}
          </Button>
        </>
      }
    />
  )
  const body = !data ? (
    failed ? (
      <LoadFailedState size="page" heading={copy.loadFailed} failed={failed} onRetry={retry} />
    ) : (
      <>
        <StatStrip tiles={[]} loading placeholders={5} />
        <DataCardSkeleton fields={0} lines={6} />
      </>
    )
  ) : (
    <>
      <AdsTiles now={data.totals} before={data.before} />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_23rem]">
        <div className="flex min-w-0 flex-col gap-6 *:h-auto">
          <AdsChart
            series={data.series}
            salesPaise={data.totals.salesPaise}
            spendWithGstPaise={data.totals.spendWithGstPaise}
          />
          <CampaignsCard campaigns={data.campaigns} totals={data.totals} rangeQuery={rangeQuery} />
          {data.unmatched.orders + data.unmatched.pendingOrders > 0 ? (
            <Alert tone="info">
              <Info />
              <AlertTitle>{copy.campaigns.unmatched}</AlertTitle>
              <AlertDescription>
                {copy.campaigns.unmatchedBody(
                  data.unmatched.orders + data.unmatched.pendingOrders,
                  f.moneyWhole(data.unmatched.salesPaise + data.unmatched.pendingPaise),
                )}
              </AlertDescription>
            </Alert>
          ) : null}
        </div>
        <div className="flex flex-col gap-6 *:h-auto">
          <BudgetHintsCard campaigns={data.campaigns} rangeQuery={rangeQuery} />
          <HowWeCountCard />
        </div>
      </div>
    </>
  )

  return (
    <>
      {header}
      <AdsRangeBar range={range} onChange={onRange} />
      <AdsSyncBar
        account={account}
        syncing={syncing}
        onSync={handleSync}
        onReconnect={onReconnect}
      />
      {body}
      <ConfirmDialog
        open={disconnecting}
        onOpenChange={setDisconnecting}
        title={copy.disconnectConfirm.title}
        body={copy.disconnectConfirm.body}
        confirmLabel={copy.disconnectConfirm.confirm}
        tone="destructive"
        onConfirm={handleDisconnect}
      />
    </>
  )
}
