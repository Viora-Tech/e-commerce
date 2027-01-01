'use client'

import type { AnalyticsOverview, HomeAnalytics } from '@commerce/api'
import { BarChart3, Plus, RotateCcw } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import { Button } from '@commerce/ui/shadcn/button'
import { useEffect, useState } from 'react'
import Link from '@/components/layout/link'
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
import OverviewMoreMenu from './overview-more-menu'
import RangeFailed from './range-failed'
import TargetCards from './targets/target-cards'
import TargetsLayer from './targets/targets-layer'
import TargetsMenu from './targets/targets-menu'
import { useTargets } from './targets/use-targets'
import { useAutoRefresh } from './use-auto-refresh'
import { useCheckoutDropOff } from './use-checkout-drop-off'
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
 * Customize lets the viewer swap the top metrics and hide cards (kept in this browser). The ⋯ menu
 * also turns on auto-refresh (every five minutes) and full screen; Try targets adds Shopify's
 * target cards above the grid.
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
  const [fullscreen, setFullscreen] = useState(false)
  const visitors = useVisitorReport(range)
  const dropOff = useCheckoutDropOff(range)
  const targets = useTargets()
  const autoRefresh = useAutoRefresh(() => {
    setAttempt((n) => n + 1)
    targets.reload()
  })

  useEffect(() => {
    const sync = () => setFullscreen(document.fullscreenElement !== null)
    document.addEventListener('fullscreenchange', sync)
    return () => document.removeEventListener('fullscreenchange', sync)
  }, [])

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

  /* The whole window goes full screen and the dashboard covers it, so menus, dialogs and the
   * target page (portalled to the body) still show on top. */
  const handleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen()
    else void document.documentElement.requestFullscreen?.()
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
      <OverviewMoreMenu
        autoRefresh={autoRefresh.on}
        onAutoRefresh={autoRefresh.toggle}
        fullscreen={fullscreen}
        onFullscreen={handleFullscreen}
        onCustomize={() => setCustomizing(true)}
        onExport={handleExport}
      />
      <TargetsMenu
        onCreate={() => targets.setSeed({ kind: 'new' })}
        onSuggest={() => targets.setSuggesting(true)}
      />
      <Button size="sm" nativeButton={false} render={<Link href={routes.analytics.query()} />}>
        {copy.newExploration}
      </Button>
    </>
  )

  return (
    <PageBody className={cn(fullscreen && 'fixed inset-0 z-40 overflow-y-auto bg-background')}>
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
          <TargetCards
            targets={targets.list}
            onEdit={(target) => targets.setSeed({ kind: 'edit', target })}
            onChanged={targets.reload}
          />
          <DashGrid
            overview={data.overview}
            metrics={data.metrics}
            visitors={visitors}
            dropOff={dropOff}
            rangeLabel={spanLabel(toHomeRange(range))}
            comparedLabel={compared ? spanLabel(compared) : null}
            hidden={layout.hidden}
            onHide={customizing ? layout.hide : null}
            loading={loading}
          />
        </>
      )}
      <TargetsLayer targets={targets} />
    </PageBody>
  )
}
