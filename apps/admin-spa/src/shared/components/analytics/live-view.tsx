'use client'

import type {
  AnalyticsLive,
  AnalyticsOverview,
  DashboardSummary,
  HomeAnalytics,
} from '@commerce/api'
import { Eye, EyeOff, FullViewIcon, Globe } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import { Button } from '@commerce/ui/shadcn/button'
import { useEffect, useRef, useState } from 'react'
import { formatMetric } from '@/components/home/analytics/metric-meta'
import { analyticsDashboardContent } from '@/data/analytics-dashboard'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { istToday } from '@/lib/home-range'
import { formatCompact, formatPaiseWhole } from '@/lib/money'
import { routes } from '@/lib/routes'
import { LIVE_GLASS } from './analytics-styles'
import AnalyticsTopBar from './analytics-top-bar'
import DashCard from './dash-card'
import LiveGlobeHero from './live-globe/live-globe-hero'
import LiveStatCard from './live-stat-card'
import RankedList, { type RankedRow } from './ranked-list'
import { useVisitorReport } from './use-visitor-report'

type LiveViewProps = {
  initial: AnalyticsLive
  globe: DashboardSummary
  today: { overview: AnalyticsOverview; metrics: HomeAnalytics }
}

const POLL_MS = 15_000
/* Today's totals change slowly; they refresh every fourth tick. */
const TODAY_EVERY = 4

function shares<T>(
  items: T[],
  label: (t: T) => string,
  value: (t: T) => number,
  show: (n: number) => string,
): RankedRow[] {
  const top = Math.max(0, ...items.map(value))
  return items.map((t, i) => ({
    key: `${label(t)}-${i}`,
    label: label(t),
    value: show(value(t)),
    share: top > 0 ? value(t) / top : 0,
  }))
}

/**
 * Live view, laid out as Shopify's Live View: the slim "Live view · Just now" bar with the eye
 * (hide the panel) and full-screen buttons, a column of cards on the left (visitors right now,
 * today's sales, sessions and orders, customer behavior, sessions by location, sales by
 * product) and the globe filling the rest. Refreshes itself every 15 seconds.
 */
export default function LiveView({ initial, globe, today: initialToday }: LiveViewProps) {
  // Hooks
  const copy = useCopy(analyticsDashboardContent)
  const fmt = useFormat()
  const [data, setData] = useState(initial)
  const [today, setToday] = useState(initialToday)
  const [hidden, setHidden] = useState(false)
  const [full, setFull] = useState(false)
  const stage = useRef<HTMLDivElement>(null)
  const visitors = useVisitorReport({ key: 'custom', from: istToday(), to: istToday() })

  useEffect(() => {
    let live = true
    let tick = 0
    const poll = () => {
      tick += 1
      /* A missed poll keeps the last figures; the next tick asks again. */
      api.analytics
        .live()
        .then((next) => live && setData(next))
        .catch(() => undefined)
      if (tick % TODAY_EVERY !== 0) return
      const date = istToday()
      Promise.all([
        api.analytics.overview({ range: { key: 'today' } }),
        api.dashboard.analytics({ from: date, to: date, compare: 'none' }),
      ])
        .then(([overview, metrics]) => live && setToday({ overview, metrics }))
        .catch(() => undefined)
    }
    const timer = setInterval(poll, POLL_MS)
    return () => {
      live = false
      clearInterval(timer)
    }
  }, [])

  useEffect(() => {
    const sync = () => setFull(document.fullscreenElement !== null)
    document.addEventListener('fullscreenchange', sync)
    return () => document.removeEventListener('fullscreenchange', sync)
  }, [])

  // Event handlers
  const handleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen()
    else void stage.current?.requestFullscreen()
  }

  // Render logic
  const c = copy.live
  const m = today.metrics.metrics
  const checkouts = today.overview.funnel.find((s) => s.id === 'checkouts')?.value ?? 0
  const locations =
    visitors?.state === 'ready'
      ? shares(
          visitors.report.breakdowns.countries,
          (r) => r.label ?? '-',
          (r) => r.count,
          formatCompact,
        )
      : []
  const products = shares(
    today.overview.topProducts,
    (p) => p.title,
    (p) => p.revenuePaise,
    formatPaiseWhole,
  )
  const header = (
    <AnalyticsTopBar
      section={{ label: c.title, href: routes.analytics.live(), icon: Globe }}
      meta={
        <>
          <span aria-hidden="true" className="size-2 rounded-full bg-info ring-3 ring-info/20" />
          {c.justNow}
        </>
      }
      actions={
        <>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-pressed={hidden}
            aria-label={hidden ? c.showPanel : c.hidePanel}
            onClick={() => setHidden((v) => !v)}
          >
            {hidden ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={full ? c.exitFullscreen : c.fullscreen}
            onClick={handleFullscreen}
          >
            <FullViewIcon aria-hidden="true" />
          </Button>
        </>
      }
    />
  )
  const panel = (
    <>
      <div className="grid grid-cols-2 gap-3">
        <LiveStatCard
          title={c.visitors}
          help={c.visitorsHelp}
          value={formatCompact(data.visitors.last30)}
          series={data.visitors.perMinute}
        />
        <LiveStatCard
          title={c.totalSales}
          help={c.todayHelp}
          value={formatMetric(fmt, 'sales', m.sales.value)}
          series={m.sales.series}
        />
        <LiveStatCard
          title={c.sessions}
          help={c.todayHelp}
          value={formatMetric(fmt, 'sessions', m.sessions.value)}
          series={m.sessions.series}
        />
        <LiveStatCard
          title={c.orders}
          help={c.todayHelp}
          value={formatMetric(fmt, 'orders', m.orders.value)}
          series={m.orders.series}
        />
      </div>
      <DashCard title={c.behavior} help={c.behaviorHelp} className={cn(LIVE_GLASS, 'min-h-0')}>
        <dl className="grid grid-cols-3 divide-x divide-border">
          {[
            { id: 'carts', label: c.carts, value: data.activeCarts },
            { id: 'checkout', label: c.checkingOut, value: checkouts },
            { id: 'purchased', label: c.purchased, value: m.orders.value },
          ].map((s) => (
            <div key={s.id} className="flex min-w-0 flex-col gap-1 px-2 first:pl-0 last:pr-0">
              <dt className="truncate text-caption text-muted-foreground">{s.label}</dt>
              <dd className="text-body-strong text-ink-strong tabular-nums">
                {formatCompact(s.value)}
              </dd>
            </div>
          ))}
        </dl>
      </DashCard>
      <DashCard
        title={c.locations}
        help={copy.cards.locations.help}
        empty={locations.length === 0}
        className={cn(LIVE_GLASS, 'min-h-[10rem]')}
      >
        <RankedList rows={locations} />
      </DashCard>
      <DashCard
        title={c.products}
        help={copy.cards.products.help}
        empty={products.length === 0}
        className={cn(LIVE_GLASS, 'min-h-[10rem]')}
      >
        <RankedList rows={products} />
      </DashCard>
    </>
  )

  return (
    <div
      ref={stage}
      className="h-[calc(100svh-3.5rem)] min-h-[34rem] w-full bg-background md:h-[calc(100svh-4rem)]"
    >
      <LiveGlobeHero initial={globe} header={header} panel={panel} panelHidden={hidden} />
    </div>
  )
}
