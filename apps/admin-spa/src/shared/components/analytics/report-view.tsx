'use client'

import type { ReportDefinition, ReportResult } from '@commerce/api'
import {
  Bookmark,
  ChevronDown,
  Download,
  FileText,
  Printer,
  SlidersHorizontal,
} from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import { Button } from '@commerce/ui/shadcn/button'
import { Card } from '@commerce/ui/shadcn/card'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@commerce/ui/shadcn/dropdown-menu'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import NameDialog from '@/components/fields/name-dialog'
import PageBody from '@/components/layout/page-body'
import { analyticsContent } from '@/data/analytics'
import { analyticsDashboardContent } from '@/data/analytics-dashboard'
import { useCopy, useFormat } from '@/hooks/use-copy'
import type { LoadFailure } from '@/hooks/use-load'
import { apiRange, type RangeState, rangeQuery, sameRange } from '@/lib/analytics-range'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { downloadCsv } from '@/lib/csv'
import { isForbidden } from '@/lib/forbidden'
import { csvOf } from '@/lib/report-csv'
import { markReportViewed } from '@/lib/report-views'
import { routes } from '@/lib/routes'
import AnalyticsRangeBar from './analytics-range-bar'
import { RANGE_PILL } from './analytics-styles'
import AnalyticsTopBar from './analytics-top-bar'
import PaybackView from './payback/payback-view'
import ProfitInsightsCard from './profit-insights-card'
import RangeFailed from './range-failed'
import ReportChart from './report-chart'
import ReportControls from './report-controls'
import ReportTable from './report-table'

type ReportViewProps = {
  report: ReportDefinition
  initialRange: RangeState
  initial: ReportResult
}

type Shape = ReportDefinition['chart']

const TIME = { hour: 'numeric', minute: '2-digit' } as const

/**
 * One report, laid out as Shopify's: the slim "‹ Reports / Name · Refreshed …" bar with More
 * actions (Export, Print, Save report), the date and compare pills with a Controls toggle, the
 * chart and the table on the left and the Controls panel (metric, dimension, visualization) on
 * the right.
 */
export default function ReportView({ report, initialRange, initial }: ReportViewProps) {
  // Hooks
  const analyticsCopy = useCopy(analyticsContent)
  const copy = useCopy(analyticsDashboardContent)
  const fmt = useFormat()
  const [range, setRange] = useState(initialRange)
  const [data, setData] = useState(initial)
  const [shape, setShape] = useState<Shape>(report.chart)
  const [metric, setMetric] = useState(report.metric)
  const [controls, setControls] = useState(true)
  const [saving, setSaving] = useState(false)
  const [loading, setLoading] = useState(false)
  const [failed, setFailed] = useState<LoadFailure | false>(false)
  const [attempt, setAttempt] = useState(0)
  const [refreshedAt, setRefreshedAt] = useState<Date | null>(null)

  useEffect(() => {
    markReportViewed(`report:${report.slug}`)
  }, [report.slug])

  useEffect(() => {
    setFailed(false)
    setRefreshedAt(new Date())
    if (sameRange(range, initialRange) && attempt === 0) {
      setData(initial)
      setLoading(false)
      return
    }
    let live = true
    setLoading(true)
    api.analytics
      .report({ slug: report.slug, range: apiRange(range) })
      .then((next) => {
        if (live) setData(next)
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
  }, [range, initialRange, initial, report.slug, attempt])

  // Event handlers
  const handleRange = (next: RangeState) => {
    setRange(next)
    window.history.replaceState(
      null,
      '',
      `${routes.analytics.report(report.slug)}${rangeQuery(next)}`,
    )
  }

  const handleSave = async (name: string) => {
    try {
      await api.analytics.saveReport({ name, reportSlug: report.slug, range: apiRange(range) })
      toast.success(analyticsCopy.reports.save.saved)
      setSaving(false)
    } catch (err) {
      toast.error(errorText(err, String(err)))
    }
  }
  const handleExport = () => {
    const span = report.ranged ? `${data.range.from}-to-${data.range.to}` : data.range.to
    downloadCsv(`${report.slug}-${span}.csv`, csvOf(report, data))
  }

  // Render logic
  const c = analyticsCopy.reports

  return (
    <PageBody>
      <AnalyticsTopBar
        section={{ label: c.title, href: routes.analytics.reports(), icon: FileText }}
        back={routes.analytics.reports()}
        current={report.title}
        meta={refreshedAt ? copy.refreshed(fmt.pattern(refreshedAt, TIME).toLowerCase()) : null}
        actions={
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button variant="outline" size="sm" />}>
              {copy.more}
              <ChevronDown aria-hidden="true" data-icon="inline-end" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-44">
              <DropdownMenuItem onClick={handleExport}>
                <Download aria-hidden="true" />
                {copy.export}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => window.print()}>
                <Printer aria-hidden="true" />
                {copy.print}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => setSaving(true)}>
                <Bookmark aria-hidden="true" />
                {copy.reportPage.save}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        }
      />
      {report.ranged ? (
        <AnalyticsRangeBar
          value={range}
          onChange={handleRange}
          actions={
            <button
              type="button"
              aria-pressed={controls}
              onClick={() => setControls((v) => !v)}
              className={RANGE_PILL}
            >
              <SlidersHorizontal aria-hidden="true" />
              {copy.reportPage.controls}
            </button>
          }
        />
      ) : null}
      {failed ? (
        <RangeFailed
          failed={failed}
          heading={c.loadFailed}
          onRetry={() => setAttempt((n) => n + 1)}
        />
      ) : (
        <div
          className={cn(
            'grid grid-cols-1 items-start gap-4',
            controls && !data.payback && 'lg:grid-cols-[minmax(0,1fr)_16rem]',
          )}
        >
          {/* The figures dim while the new range loads, so the old ones are not read as new. */}
          <div
            aria-busy={loading || undefined}
            className={cn(
              'flex min-w-0 flex-col gap-4 transition-opacity duration-150',
              loading && 'pointer-events-none opacity-50',
            )}
          >
            {data.profit ? <ProfitInsightsCard insights={data.profit} /> : null}
            {data.payback ? (
              <PaybackView rows={data.rows} summary={data.payback} />
            ) : (
              <>
                <ReportChart report={report} data={data} shape={shape} metric={metric} />
                <Card className="gap-0 overflow-hidden rounded-lg p-0">
                  <ReportTable report={report} data={data} />
                </Card>
              </>
            )}
          </div>
          {controls && !data.payback ? (
            <ReportControls
              report={report}
              metric={metric}
              onMetric={setMetric}
              shape={shape}
              onShape={setShape}
            />
          ) : null}
        </div>
      )}
      {saving ? (
        <NameDialog
          title={c.save.title}
          description={c.save.help}
          label={c.save.name}
          cancelLabel={c.save.cancel}
          maxLength={120}
          submitLabel={c.save.confirm}
          initialName={report.title}
          onCancel={() => setSaving(false)}
          onSubmit={handleSave}
        />
      ) : null}
    </PageBody>
  )
}
