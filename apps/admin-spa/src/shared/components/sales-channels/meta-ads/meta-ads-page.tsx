'use client'

import { useEffect } from 'react'
import { toast } from 'sonner'
import LoadFailedState from '@/components/apps/shared/load-failed-state'
import DataCardSkeleton from '@/components/layout/data-card-skeleton'
import PageBody from '@/components/layout/page-body'
import PageHeaderSkeleton from '@/components/layout/page-header-skeleton'
import { metaAdsContent } from '@/data/meta-ads'
import { useCopy } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import { useRouter, useSearchParams } from '@/lib/navigation'
import AdsConnect from './ads-connect'
import AdsOverview from './ads-overview'
import AdsWaiting from './ads-waiting'
import MetaTabs from './meta-tabs'
import { useAdsRange } from './use-ads-range'

/**
 * Sales channels › Facebook › Ads results: waiting for Meta's approval, connect (allow
 * `ads_read`, pick the ad account), or the overview once connected.
 */
export default function MetaAdsPage() {
  // Hooks
  const copy = useCopy(metaAdsContent)
  const router = useRouter()
  const params = useSearchParams()
  const [range, setRange] = useAdsRange()
  const { data: state, failed, retry } = useLoad(() => api.metaAds.state())

  // Back from Facebook: say how it went once, then drop the flag from the address.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs once per `?connect=` value
  useEffect(() => {
    const returned = params.get('connect')
    if (!returned) return
    if (returned === 'connected') toast.success(copy.returned.connected)
    else if (returned === 'failed')
      toast.error(copy.returned.failed, { description: params.get('reason') ?? undefined })
    else toast(copy.returned.cancelled)
    const url = new URL(window.location.href)
    url.searchParams.delete('connect')
    url.searchParams.delete('reason')
    router.replace(`${url.pathname}${url.search}`)
  }, [params.get('connect')])

  // Event handlers
  const handleReconnect = async () => {
    try {
      const r = await api.metaAds.connect()
      window.location.assign(r.url)
    } catch {
      toast.error(copy.returned.failed)
    }
  }

  // Render logic
  const content = !state ? (
    failed ? (
      <LoadFailedState size="page" heading={copy.loadFailed} failed={failed} onRetry={retry} />
    ) : (
      <>
        <PageHeaderSkeleton />
        <DataCardSkeleton fields={0} lines={4} />
      </>
    )
  ) : state.kind === 'waiting' ? (
    <AdsWaiting askedOn={state.askedOn} />
  ) : state.kind === 'connect' ? (
    <AdsConnect state={state} onPicked={retry} />
  ) : (
    <AdsOverview
      account={state.account}
      range={range}
      onRange={setRange}
      onReconnect={handleReconnect}
      onChanged={retry}
    />
  )

  return (
    <PageBody width="detail">
      <MetaTabs />
      {content}
    </PageBody>
  )
}
