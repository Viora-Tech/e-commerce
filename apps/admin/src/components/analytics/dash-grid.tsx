'use client'

import type { AnalyticsOverview, HomeAnalytics } from '@commerce/api'
import type { HomeMetric } from '@commerce/core/home-metrics'
import { cn } from '@commerce/ui/lib/utils'
import type { ReactNode } from 'react'
import CheckoutDropOffList from '@/components/abandoned/checkout-drop-off-list'
import { formatMetric, formatTick, METRIC_META } from '@/components/home/analytics/metric-meta'
import Link from '@/components/layout/link'
import { methodLabel } from '@/components/orders/order-detail-types'
import { analyticsDashboardContent } from '@/data/analytics-dashboard'
import { INDIAN_STATES } from '@/data/india'
import { orderDetailContent } from '@/data/order-detail'
import { umamiContent } from '@/data/umami'
import { useCopy, useFormat, useLocale } from '@/hooks/use-copy'
import { INTL_LOCALE } from '@/lib/i18n'
import { formatCompact, formatPaiseWhole } from '@/lib/money'
import { routes } from '@/lib/routes'
import AddressStepStops from './address-step-stops'
import BreakdownLines from './breakdown-lines'
import DashCard from './dash-card'
import FunnelColumns from './funnel-columns'
import OverTimeChart from './over-time-chart'
import RankedList, { type RankedRow } from './ranked-list'
import type { CheckoutDropOffData } from './use-checkout-drop-off'
import type { DashCardId } from './use-dash-layout'
import type { VisitorReport } from './use-visitor-report'

type DashGridProps = {
  overview: AnalyticsOverview
  metrics: HomeAnalytics
  visitors: VisitorReport | null
  /** Checkout drop-off for this range (`analytics.checkoutDropOff`); null while it loads. */
  dropOff: CheckoutDropOffData | null
  /** The legend's names for this range and the compared one (null when not comparing). */
  rangeLabel: string
  comparedLabel: string | null
  hidden: readonly DashCardId[]
  onHide: ((card: DashCardId) => void) | null
  loading: boolean
}

type UmamiList = 'devices' | 'countries' | 'referrers' | 'pages'

const EMPTY_MAX = { money: 1000, count: 10, percent: 100 } as const

function hourLabel(h: string): string {
  const n = Number(h)
  const suffix = n < 12 ? 'am' : 'pm'
  return `${n % 12 === 0 ? 12 : n % 12} ${suffix}`
}

function ranked<T>(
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
 * The cards under the metric row, in Shopify's grid: total sales over time (two columns) beside
 * its breakdown, then three to a row. Over-time cards draw `dashboard.analytics` lines (this
 * range solid, the compared one dashed); lists come from the overview and the Umami app.
 */
export default function DashGrid({
  overview,
  metrics,
  visitors,
  dropOff,
  rangeLabel,
  comparedLabel,
  hidden,
  onHide,
  loading,
}: DashGridProps) {
  // Hooks
  const copy = useCopy(analyticsDashboardContent)
  const detail = useCopy(orderDetailContent)
  const umamiCopy = useCopy(umamiContent)
  const fmt = useFormat()
  const locale = useLocale()

  // Helpers
  const label = (l: string) =>
    metrics.hourly
      ? hourLabel(l)
      : fmt.pattern(new Date(`${l}T00:00:00`), { day: 'numeric', month: 'short' })
  const country = (code: string) => {
    try {
      const regions = new Intl.DisplayNames([INTL_LOCALE[locale]], { type: 'region' })
      return regions.of(code.toUpperCase()) ?? code
    } catch {
      return code
    }
  }
  const umamiRows = (list: UmamiList): RankedRow[] | null => {
    if (visitors?.state !== 'ready') return null
    const rows = visitors.report.breakdowns[list]
    return ranked(
      rows,
      (r) =>
        r.label === null
          ? umamiCopy.visitors.lists[list].none
          : list === 'countries'
            ? country(r.label)
            : list === 'devices'
              ? ((umamiCopy.visitors.devices as Record<string, string>)[r.label] ?? r.label)
              : r.label,
      (r) => r.count,
      formatCompact,
    )
  }

  const card = (
    id: DashCardId,
    body: {
      href?: string
      value?: ReactNode
      empty: boolean
      emptyText?: ReactNode
      className?: string
      children?: ReactNode
    },
  ) =>
    hidden.includes(id) ? null : (
      <DashCard
        key={id}
        title={copy.cards[id].title}
        help={copy.cards[id].help}
        href={body.href}
        value={body.value}
        empty={body.empty}
        emptyText={body.emptyText}
        onHide={onHide ? () => onHide(id) : undefined}
        loading={loading}
        className={body.className}
      >
        {body.children}
      </DashCard>
    )
  const line = (id: DashCardId, metric: HomeMetric, href?: string) => {
    const m = metrics.metrics[metric]
    const points = metrics.labels.map((l, i) => ({
      label: label(l),
      value: m.series[i] ?? 0,
      before: m.previousSeries?.[i] ?? null,
    }))
    return card(id, {
      href,
      value: formatMetric(fmt, metric, m.value),
      empty: false,
      className: id === 'totalSales' ? 'lg:col-span-2' : undefined,
      children: (
        <OverTimeChart
          points={points}
          valueLabel={rangeLabel}
          beforeLabel={m.previousSeries ? comparedLabel : null}
          formatTooltip={(v) => formatMetric(fmt, metric, v)}
          formatTick={(v) => formatTick(fmt, metric, v)}
          emptyMax={EMPTY_MAX[METRIC_META[metric].kind]}
          className={id === 'totalSales' ? 'h-[15rem]' : undefined}
        />
      ),
    })
  }
  const list = (id: DashCardId, rows: RankedRow[] | null, href?: string) =>
    card(id, {
      href,
      empty: rows === null || rows.length === 0,
      emptyText:
        rows === null && visitors !== null ? (
          <span className="flex flex-col items-center gap-1">
            {copy.umamiOff}
            <Link href={routes.apps.page('umami')} className="text-link hover:underline">
              {copy.umamiSetUp}
            </Link>
          </span>
        ) : undefined,
      children: rows ? <RankedList rows={rows} /> : null,
    })
  const money = (n: number) => formatPaiseWhole(n)
  const stateName = (code: string | null) =>
    INDIAN_STATES.find((s) => s.code === code)?.name ?? code ?? '-'

  // Render logic
  const funnelEmpty = overview.funnel.every((s) => s.value === 0)

  return (
    <div className={cn('grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3')}>
      {line('totalSales', 'sales', routes.analytics.report('sales-over-time'))}
      {card('breakdown', {
        href: routes.analytics.report('gross-to-net'),
        empty: false,
        children: (
          <BreakdownLines
            breakdown={overview.salesBreakdown}
            href={routes.analytics.report('gross-to-net')}
            comparing={comparedLabel !== null}
          />
        ),
      })}
      {list(
        'channels',
        ranked(
          overview.channels.filter((c) => c.orders > 0),
          (c) => copy.channels[c.channel] ?? c.channel,
          (c) => c.revenuePaise,
          money,
        ),
        routes.analytics.report('sales-by-channel'),
      )}
      {line('aov', 'aov', routes.analytics.report('aov-over-time'))}
      {list(
        'products',
        ranked(
          overview.topProducts,
          (p) => p.title,
          (p) => p.revenuePaise,
          money,
        ),
        routes.analytics.report('sales-by-product'),
      )}
      {line('sessions', 'sessions')}
      {line('conversion', 'conversion')}
      {card('funnel', {
        empty: funnelEmpty,
        children: <FunnelColumns steps={overview.funnel} />,
      })}
      {card('checkoutDropOff', {
        href: routes.orders.abandonedCheckouts(),
        empty: !dropOff || dropOff.funnel.opened === 0,
        children: dropOff ? (
          <div className="flex flex-col gap-4">
            <CheckoutDropOffList funnel={dropOff.funnel} />
            <AddressStepStops stops={dropOff.addressStops} />
          </div>
        ) : null,
      })}
      {list('devices', umamiRows('devices'))}
      {list('locations', umamiRows('countries'))}
      {list(
        'states',
        ranked(
          overview.salesByState,
          (s) => stateName(s.stateCode),
          (s) => s.revenuePaise,
          money,
        ),
        routes.analytics.report('sales-by-state'),
      )}
      {list('referrers', umamiRows('referrers'))}
      {list('pages', umamiRows('pages'))}
      {list(
        'payments',
        ranked(
          overview.paymentMethods,
          (p) => methodLabel(p.method, detail),
          (p) => p.revenuePaise,
          money,
        ),
        routes.analytics.report('sales-by-payment-method'),
      )}
    </div>
  )
}
