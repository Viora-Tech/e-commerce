'use client'

import type { ReportColumn, ReportDefinition, ReportResult } from '@commerce/api'
import ChartLoading from '@/components/layout/chart-loading'
import DataCard from '@/components/layout/data-card'
import DeltaChip from '@/components/layout/delta-chip'
import EmptyState from '@/components/layout/empty-state'
import { analyticsContent } from '@/data/analytics'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { lazyPart } from '@/lib/lazy-part'
import { change, formatCell, LOWER_IS_BETTER } from '@/lib/report-format'

type ReportChartProps = {
  /** Overrides the shape the report declares (the Visualization control). */
  shape?: ReportDefinition['chart']
  /** Plots another numeric column than the report's own metric (the Metrics control). */
  metric?: string | undefined
  report: ReportDefinition
  data: ReportResult
}

const LABEL_MAX = 18
const BAR_ROWS = 10
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/
const SHORT = { day: 'numeric', month: 'short' } as const
const LONG = { day: 'numeric', month: 'short', year: 'numeric' } as const

/* recharts is large: it loads only where a chart is drawn. */
const ReportChartPlot = lazyPart(() => import('./report-chart-plot'), {
  ssr: false,
  loading: () => <ChartLoading />,
})

function shorten(text: string): string {
  return text.length > LABEL_MAX ? `${text.slice(0, LABEL_MAX - 1)}…` : text
}

/** The metric's column, or a money column for reports whose chart is a daily sales line. */
function metricColumn(report: ReportDefinition, id: string): ReportColumn {
  return report.columns.find((c) => c.id === id) ?? { id, kind: 'money' }
}

const num = (v: unknown): number | null => (typeof v === 'number' ? v : null)

/**
 * The picture above the table, headed as Shopify's: the metric's name small and bold, its total
 * and change under it, then a line across the range with the compared one dashed behind it (or
 * the top rows as bars), and a legend naming both date spans.
 */
export default function ReportChart({ report, data, shape, metric: picked }: ReportChartProps) {
  // Hooks
  const copy = useCopy(analyticsContent)
  const fmt = useFormat()

  // Helpers
  const day = (iso: string, opts: Intl.DateTimeFormatOptions) =>
    fmt.pattern(new Date(`${iso}T00:00:00`), opts)
  const span = (s: { from: string; to: string }) =>
    s.from === s.to ? day(s.from, LONG) : `${day(s.from, SHORT)} – ${day(s.to, LONG)}`

  // Render logic
  const c = copy.reports
  const own = !picked || picked === report.metric
  const metric = metricColumn(report, own ? report.metric : picked)
  const first = report.columns[0] as ReportColumn
  /* A report whose rows are not days (gross to net) charts daily total sales instead. */
  const ownSeries = own && !(metric.id in data.totals)
  const label = ownSeries ? c.columns.totalSales : (c.columns[metric.id] ?? metric.id)
  const bars = (shape ?? report.chart) === 'bars'
  const raw = own
    ? data.chart
    : data.rows
        .map((r) => ({
          label: String(r.values[first.id] ?? ''),
          value: num(r.values[metric.id]) ?? 0,
          previous: null,
        }))
        .filter((p) => first.kind === 'date' || p.value > 0)
        .slice(0, first.kind === 'date' ? undefined : BAR_ROWS)
  const points = raw.map((p) => ({
    label: shorten(formatCell(ISO_DATE.test(p.label) ? 'date' : first.kind, p.label)),
    value: p.value,
    previous: p.previous,
  }))
  const hasPrevious = data.previousTotals !== null && points.some((p) => p.previous !== null)
  const total = ownSeries ? points.reduce((n, p) => n + p.value, 0) : data.totals[metric.id]
  const previousTotal = ownSeries
    ? points.reduce((n, p) => n + (p.previous ?? 0), 0)
    : data.previousTotals?.[metric.id]
  const ranged = report.ranged && data.range.from !== ''

  return (
    <DataCard
      meta={<span className="font-semibold text-ink-strong">{label}</span>}
      title={
        <span className="flex items-baseline gap-2 tabular-nums">
          {total === undefined ? '' : formatCell(metric.kind, total)}
          {data.previousTotals ? (
            <DeltaChip
              delta={change(total, previousTotal)}
              invert={LOWER_IS_BETTER.has(metric.id)}
            />
          ) : null}
        </span>
      }
      action={
        report.ranged ? null : <p className="text-caption text-muted-foreground">{c.snapshot}</p>
      }
    >
      {points.length === 0 ? (
        <EmptyState variant="inline" body={c.empty} />
      ) : (
        <div className="flex flex-col gap-2">
          <div className="h-[16rem] w-full">
            <ReportChartPlot
              points={points}
              label={label}
              previousLabel={c.previous}
              kind={metric.kind}
              hasPrevious={hasPrevious}
              bars={bars}
            />
          </div>
          {ranged ? (
            <ul className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-period text-muted-foreground">
              <li className="flex items-center gap-1.5">
                <span aria-hidden="true" className="size-2 rounded-full bg-chart-1" />
                {span(data.range)}
              </li>
              {hasPrevious && data.previousRange ? (
                <li className="flex items-center gap-1.5">
                  <span aria-hidden="true" className="size-2 rounded-full bg-chart-5" />
                  {span(data.previousRange)}
                </li>
              ) : null}
            </ul>
          ) : null}
        </div>
      )}
    </DataCard>
  )
}
