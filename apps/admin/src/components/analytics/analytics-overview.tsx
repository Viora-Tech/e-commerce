'use client'

import type { AnalyticsOverview, HomeAnalytics } from '@commerce/api'
import { BarChart3, Download, MoreHorizontal, Pencil, Plus, RotateCcw } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@commerce/ui/shadcn/dropdown-menu'
import Link from 'next/link'
import { useEffect, useState } from 'react'
import PageBody from '@/components/layout/page-body'
import { analyticsDashboardContent } from '@/data/analytics-dashboard'
import { useCopy, useFormat } from '@/hooks/use-copy'
import type { LoadFailure } from '@/hooks/use-load'
import {
  apiRange,
  comparedSpan,
  type RangeState,
  rangeQuery,
  sameRange,
  toHomeRange,
} from '@/lib/analytics-range'
import { api } from '@/lib/api-client'
import { downloadCsv, toCsv } from '@/lib/csv'
import { isForbidden } from '@/lib/forbidden'
import { routes } from '@/lib/routes'
import AnalyticsRangeBar from './analytics-range-bar'
import AnalyticsTopBar from './analytics-top-bar'
import DashGrid from './dash-grid'
import MetricCard from './metric-card'
import RangeFailed from './range-failed'
import { useDashLayout } from './use-dash-layout'
import { useVisitorReport } from './use-visitor-report'

type AnalyticsOverviewPageProps = {
  initialRange: RangeState
  initial: AnalyticsOverview
  initialMetrics: HomeAnalytics
}

type Loaded = { overview: AnalyticsOverview; metrics: HomeAnalytics }

const SHORT = { day: 'numeric', month: 'short' } as const
const LONG = { day: 'numeric', month: 'short', year: 'numeric' } as const
const TIME = { hour: 'numeric', minute: '2-digit' } as const

/**
 * Analytics, laid out as Shopify's dashboard: the slim "Analytics · Refreshed …" bar with More
 * actions and New exploration, the date and compare pills, four metric cards, then the card grid.
 * Customize lets the viewer swap the top metrics and hide cards (kept in this browser).
 */
export default function AnalyticsOverviewPage({
  initialRange,
  initial,
  initialMetrics,
}: AnalyticsOverviewPageProps) {
  // Hooks
  const copy = useCopy(analyticsDashboardContent)
  const fmt = useFormat()
  const layout = useDashLayout()
  const [range, setRange] = useState(initialRange)
  const [data, setData] = useState<Loaded>({ overview: initial, metrics: initialMetrics })
  const [loading, setLoading] = useState(false)
  const [failed, setFailed] = useState<LoadFailure | false>(false)
  const [attempt, setAttempt] = useState(0)
  const [customizing, setCustomizing] = useState(false)
  const [refreshedAt, setRefreshedAt] = useState<Date | null>(null)
  const visitors = useVisitorReport(range)

  useEffect(() => {
    setFailed(false)
    setRefreshedAt(new Date())
    if (sameRange(range, initialRange) && attempt === 0) {
      setData({ overview: initial, metrics: initialMetrics })
      setLoading(false)
      return
    }
    let live = true
    setLoading(true)
    const { from, to } = toHomeRange(range)
    Promise.all([
      api.analytics.overview({ range: apiRange(range) }),
      api.dashboard.analytics({ from, to, compare: range.compare ?? 'previous' }),
    ])
      .then(([overview, metrics]) => {
        if (live) setData({ overview, metrics })
      })
      .catch((err: unknown) => {
        if (live) setFailed(isForbidden(err) ? 'no-access' : 'error')
      })
      .finally(() => {
        if (live) setLoading(false)
      })
    return () => {
      live = false
    }
  }, [range, initialRange, initial, initialMetrics, attempt])

  // Helpers
  const day = (iso: string, opts: Intl.DateTimeFormatOptions) =>
    fmt.pattern(new Date(`${iso}T00:00:00`), opts)
  const spanLabel = (span: { from: string; to: string }) =>
    span.from === span.to
      ? day(span.from, LONG)
      : `${day(span.from, SHORT)} – ${day(span.to, LONG)}`

  // Event handlers
  const handleRange = (next: RangeState) => {
    setRange(next)
    window.history.replaceState(null, '', `${routes.analytics.home()}${rangeQuery(next)}`)
  }

  const handleExport = () => {
    const sales = data.metrics.metrics.sales
    const rows = data.metrics.labels.map((l, i) => [l, (sales.series[i] ?? 0) / 100])
    const { from, to } = toHomeRange(range)
    downloadCsv(`sales-${from}-to-${to}.csv`, toCsv(['Day', 'Total sales (INR)'], rows))
  }

  // Render logic
  const compared = comparedSpan(range)
  const actions = customizing ? (
    <>
      <Button variant="outline" size="sm" onClick={layout.reset}>
        <RotateCcw aria-hidden="true" />
        {copy.reset}
      </Button>
      <Button size="sm" onClick={() => setCustomizing(false)}>
        {copy.done}
      </Button>
    </>
  ) : (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label={copy.more}
          render={<Button variant="outline" size="icon-sm" />}
        >
          <MoreHorizontal aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-44">
          <DropdownMenuItem onClick={handleExport}>
            <Download aria-hidden="true" />
            {copy.export}
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => setCustomizing(true)}>
            <Pencil aria-hidden="true" />
            {copy.customize}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Button size="sm" nativeButton={false} render={<Link href={routes.analytics.query()} />}>
        {copy.newExploration}
      </Button>
    </>
  )

  return (
    <PageBody>
      <AnalyticsTopBar
        section={{ label: copy.title, href: routes.analytics.home(), icon: BarChart3 }}
        meta={refreshedAt ? copy.refreshed(fmt.pattern(refreshedAt, TIME).toLowerCase()) : null}
        actions={actions}
      />
      <AnalyticsRangeBar value={range} onChange={handleRange} />
      {customizing && layout.hidden.length > 0 ? (
        <div className="flex flex-wrap items-center gap-2 text-caption text-muted-foreground">
          {copy.hidden}
          {layout.hidden.map((id) => (
            <Button key={id} variant="outline" size="sm" onClick={() => layout.show(id)}>
              <Plus aria-hidden="true" />
              {copy.cards[id].title}
            </Button>
          ))}
        </div>
      ) : null}
      {failed ? (
        <RangeFailed
          failed={failed}
          heading={copy.loadFailed}
          onRetry={() => setAttempt((n) => n + 1)}
        />
      ) : (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {layout.metrics.map((metric, slot) => (
              <MetricCard
                key={metric}
                metric={metric}
                figures={data.metrics.metrics[metric]}
                customizing={customizing}
                onPick={(next) => layout.pickMetric(slot, next)}
                loading={loading}
              />
            ))}
          </div>
          <DashGrid
            overview={data.overview}
            metrics={data.metrics}
            visitors={visitors}
            rangeLabel={spanLabel(toHomeRange(range))}
            comparedLabel={compared ? spanLabel(compared) : null}
            hidden={layout.hidden}
            onHide={customizing ? layout.hide : null}
            loading={loading}
          />
        </>
      )}
    </PageBody>
  )
}
