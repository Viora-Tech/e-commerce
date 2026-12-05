'use client'

import type { AnswerTable } from '@commerce/api'
import dynamic from 'next/dynamic'
import ChartLoading from '@/components/layout/chart-loading'
import { analyticsContent } from '@/data/analytics'
import { assistantContent } from '@/data/assistant'
import { useCopy } from '@/hooks/use-copy'
import { insightOf } from '@/lib/assistant-ui'
import { columnLabel, formatCell } from '@/lib/report-format'

type AnswerChartProps = {
  table: AnswerTable
}

/* recharts is large: it loads only where a chart is drawn. */
const AnswerChartPlot = dynamic(() => import('./answer-chart-plot'), {
  ssr: false,
  loading: () => <ChartLoading />,
})

/**
 * The picture above an answer's table as a Beautiful UI Insight Card (MIT, beautifului.dev):
 * one line with the number (the total, the latest rate or the leading bar), the small chart
 * under it. The number is worked out from the tool's rows, never from the model's words.
 */
export default function AnswerChart({ table }: AnswerChartProps) {
  // Hooks
  const copy = useCopy(assistantContent)
  const columns = useCopy(analyticsContent.reports.columns)

  // Early returns
  if (!table.chart || table.rows.length < 2) return null

  // Render logic
  const insight = insightOf(table)
  const what = columnLabel(columns, table.chart.y)
  const headline = insight
    ? {
        value: formatCell(insight.yKind, insight.value),
        text:
          insight.kind === 'top'
            ? copy.insight.top(formatCell(insight.xKind, insight.name))
            : insight.kind === 'total'
              ? copy.insight.total(what.toLowerCase())
              : copy.insight.latest(what),
      }
    : null

  return (
    <div className="flex flex-col gap-1.5 rounded-lg bg-muted/40 p-2.5 ring-1 ring-border animate-in fade-in duration-300">
      {headline ? (
        <p className="flex min-w-0 items-baseline gap-2">
          <span className="text-lg font-semibold tracking-tight text-ink-strong tabular-nums">
            {headline.value}
          </span>
          <span className="min-w-0 truncate text-caption text-muted-foreground">
            {headline.text}
          </span>
        </p>
      ) : null}
      <div className="h-32 w-full">
        <AnswerChartPlot table={table} />
      </div>
    </div>
  )
}
