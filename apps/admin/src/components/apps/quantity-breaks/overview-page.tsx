'use client'

import { Button } from '@commerce/ui/shadcn/button'
import LoadFailedState from '@/components/apps/shared/load-failed-state'
import DataCard from '@/components/layout/data-card'
import DataCardSkeleton from '@/components/layout/data-card-skeleton'
import EmptyState from '@/components/layout/empty-state'
import Link from '@/components/layout/link'
import PageHeader from '@/components/layout/page-header'
import { quantityBreaksContent } from '@/data/quantity-breaks'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import { routes } from '@/lib/routes'
import DealRanking from './deal-ranking'
import QuantityBreakStatsStrip from './stats-strip'

const DEALS = routes.apps.page('quantity-breaks', 'deals')

/**
 * The app's home: the last 30 days against the 30 before, then each deal by what it added. With no
 * deal yet it only asks for the first one, and never shows numbers that are not there.
 */
export default function QuantityBreakOverviewPage() {
  // Hooks
  const { overview: copy } = useCopy(quantityBreaksContent)
  const f = useFormat()
  const { data, failed, retry } = useLoad(() => api.quantityBreaks.overview(), [])

  // Render logic
  const create = (
    <Button nativeButton={false} render={<Link href={`${DEALS}/new`} />}>
      {copy.create}
    </Button>
  )
  const now = data?.stats.current
  const empty = data !== null && data.deals.length === 0
  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title={copy.title}
        summary={copy.summary}
        actions={data && !empty ? create : null}
      />
      {failed ? (
        <LoadFailedState size="page" heading={copy.loadFailed} failed={failed} onRetry={retry} />
      ) : empty ? (
        <EmptyState
          variant="page"
          heading={copy.emptyTitle}
          body={copy.emptyBody}
          action={create}
        />
      ) : (
        <>
          <QuantityBreakStatsStrip stats={data?.stats ?? null} />
          {data ? (
            <DataCard
              title={copy.dealsTitle}
              subtitle={copy.dealsSubtitle}
              action={
                <Button variant="outline" nativeButton={false} render={<Link href={DEALS} />}>
                  {copy.allDeals}
                </Button>
              }
            >
              {now?.tierOrders === 0 ? (
                <p className="pb-3 text-body text-muted-foreground">{copy.noOrders}</p>
              ) : null}
              <DealRanking deals={data.deals} byDeal={data.stats.byDeal} />
            </DataCard>
          ) : (
            <DataCardSkeleton fields={0} lines={4} />
          )}
          {now && now.tierOrders > 0 ? (
            <DataCard title={copy.savedTitle}>
              <p className="text-body">
                {copy.savedBody(
                  f.moneyWhole(now.savedPaise),
                  f.number(now.tierOrders),
                  now.tierOrders === 1,
                )}
              </p>
            </DataCard>
          ) : null}
        </>
      )}
    </div>
  )
}
