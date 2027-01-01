'use client'

import { useState } from 'react'
import { toast } from 'sonner'
import LoadFailedState from '@/components/apps/shared/load-failed-state'
import DateRangePicker from '@/components/layout/date-range-picker'
import PageHeader from '@/components/layout/page-header'
import SectionPageSkeleton from '@/components/layout/section-page-skeleton'
import { cartUpsellAnalyticsContent } from '@/data/cart-upsell-analytics'
import { useCopy } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import { downloadCsv } from '@/lib/csv'
import { type HomeRange, type RangeCompare, rangeFor } from '@/lib/home-range'
import { rangeInstants } from '@/lib/loyalty-insights'
import AnalyticsCharts from './analytics-charts'
import AnalyticsPicker, { type AnalyticsPick } from './analytics-picker'
import AnalyticsTables from './analytics-tables'
import AnalyticsTopProducts from './analytics-top-products'

const HOME = '/apps/cart-upsell'
const PRESETS = ['7d', '30d', 'thisMonth', 'lastMonth', 'thisQuarter', 'custom'] as const
const YEAR_MS = 365 * 86_400_000

/** The API's period: the range, its compared period, and the carts picked. */
function query(range: HomeRange, compare: RangeCompare, pick: AnalyticsPick) {
  const { from, to } = rangeInstants(range)
  const cartIds =
    pick.kind === 'cart' ? [pick.id] : pick.kind === 'test' ? [pick.a.id, pick.b.id] : undefined
  const year =
    compare === 'year'
      ? {
          compareFrom: new Date(from.getTime() - YEAR_MS),
          compareTo: new Date(to.getTime() - YEAR_MS),
        }
      : {}
  return { from, to, ...year, ...(cartIds ? { cartIds } : {}) }
}

/**
 * Upcart's Analytics: the cart and test picker on the left; on the right the picked carts'
 * name, the period and Compare, then Revenue (filter chips, download), Cart opens, Orders with a
 * cart add, Conversion rate and Top performing products. A test adds the two carts side by side.
 */
export default function CartUpsellAnalyticsPage() {
  // Hooks
  const copy = useCopy(cartUpsellAnalyticsContent)
  const [range, setRange] = useState<HomeRange>(() => rangeFor('30d'))
  const [compare, setCompare] = useState<RangeCompare>('previous')
  const [pick, setPick] = useState<AnalyticsPick>({ kind: 'all' })
  const carts = useLoad(() => api.cartUpsell.carts({}))
  const state = useLoad(
    () => api.cartUpsell.analytics(query(range, compare, pick)),
    [range.from, range.to, compare, JSON.stringify(pick)],
  )
  const top = useLoad(
    () => api.cartUpsell.analyticsTopProducts(query(range, compare, pick)),
    [range.from, range.to, compare, JSON.stringify(pick)],
  )

  // Event handlers
  const handleDownload = async () => {
    try {
      const { csv } = await api.cartUpsell.analyticsCsv(query(range, compare, pick))
      downloadCsv(`cart-analytics-${range.from}-${range.to}.csv`, csv)
    } catch {
      toast.error(copy.exportFailed)
    }
  }

  // Early returns
  const header = <PageHeader title={copy.title} back={{ label: copy.back, href: HOME }} />
  if (state.failed) {
    return (
      <div className="mx-auto flex w-full max-w-[64rem] flex-col gap-6">
        {header}
        <LoadFailedState
          size="page"
          heading={copy.loadFailed}
          failed={state.failed}
          onRetry={state.retry}
        />
      </div>
    )
  }

  // Render logic
  const title =
    pick.kind === 'all'
      ? copy.picker.allCarts
      : pick.kind === 'cart'
        ? pick.name
        : copy.picker.vs(pick.a.name, pick.b.name)
  return (
    <div className="mx-auto flex w-full max-w-[64rem] flex-col gap-6">
      {header}
      <div className="grid gap-6 md:grid-cols-[16rem_minmax(0,1fr)] md:items-start">
        <AnalyticsPicker carts={carts.data?.carts ?? []} pick={pick} onPick={setPick} />
        <div className="flex min-w-0 flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-card-title text-ink-strong">{title}</h2>
            <DateRangePicker
              range={range}
              compare={compare}
              presets={PRESETS}
              onApply={(r, c) => {
                setRange(r)
                setCompare(c)
              }}
            />
          </div>
          {state.data ? (
            <>
              <AnalyticsCharts
                current={state.data.current}
                previous={compare === 'none' ? null : state.data.previous}
                onDownload={handleDownload}
              />
              {pick.kind === 'test' ? (
                <div className="flex flex-col gap-2">
                  <h2 className="text-body-strong">{copy.versions}</h2>
                  <AnalyticsTables period={state.data.current} />
                </div>
              ) : null}
              <AnalyticsTopProducts rows={top.data ?? []} />
            </>
          ) : (
            <SectionPageSkeleton cards={3} title={title} />
          )}
        </div>
      </div>
    </div>
  )
}
