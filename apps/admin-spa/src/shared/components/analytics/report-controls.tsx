'use client'

import type { ReportDefinition } from '@commerce/api'
import { RadioGroup, RadioGroupItem } from '@commerce/ui/shadcn/radio-group'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@commerce/ui/shadcn/select'
import { useId } from 'react'
import { analyticsContent } from '@/data/analytics'
import { analyticsDashboardContent } from '@/data/analytics-dashboard'
import { useCopy } from '@/hooks/use-copy'
import { isNumericKind } from '@/lib/report-format'

type Shape = ReportDefinition['chart']

type ReportControlsProps = {
  report: ReportDefinition
  metric: string
  onMetric: (metric: string) => void
  shape: Shape
  onShape: (shape: Shape) => void
}

const SECTION = 'flex flex-col gap-2 border-t px-4 py-3 first:border-t-0'
const LABEL = 'text-caption font-medium text-muted-foreground'

/**
 * Shopify's report Controls panel, beside the chart: which metric the chart draws (every number
 * column the report has), the dimension its rows are split by, and the visualization (line or
 * bar). Changes only redraw this page; the report's own definition stays as it is.
 */
export default function ReportControls({
  report,
  metric,
  onMetric,
  shape,
  onShape,
}: ReportControlsProps) {
  // Hooks
  const copy = useCopy(analyticsDashboardContent.reportPage)
  const columns = useCopy(analyticsContent.reports.columns)
  const id = useId()

  // Render logic
  const numeric = report.columns.filter((c) => isNumericKind(c.kind))
  const dimension = report.columns[0]

  return (
    <aside
      aria-label={copy.controls}
      className="flex flex-col self-start overflow-hidden rounded-xl border bg-card shadow-xs"
    >
      <div className={SECTION}>
        <span className={LABEL}>{copy.metrics}</span>
        <RadioGroup
          value={metric}
          onValueChange={(v) => onMetric(String(v))}
          className="flex flex-col gap-2"
        >
          {numeric.map((c) => (
            <label
              key={c.id}
              htmlFor={`${id}-${c.id}`}
              className="flex cursor-pointer items-center gap-2 text-body text-foreground"
            >
              <RadioGroupItem id={`${id}-${c.id}`} value={c.id} />
              {columns[c.id] ?? c.id}
            </label>
          ))}
        </RadioGroup>
      </div>
      <div className={SECTION}>
        <span className={LABEL}>{copy.dimensions}</span>
        <span className="text-body text-foreground">
          {dimension && !isNumericKind(dimension.kind)
            ? (columns[dimension.id] ?? dimension.id)
            : copy.snapshotDims}
        </span>
      </div>
      <div className={SECTION}>
        <label htmlFor={`${id}-viz`} className={LABEL}>
          {copy.visualization}
        </label>
        <Select value={shape} onValueChange={(v) => onShape(v === 'bars' ? 'bars' : 'series')}>
          <SelectTrigger id={`${id}-viz`} size="sm">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="series">{copy.line}</SelectItem>
            <SelectItem value="bars">{copy.bar}</SelectItem>
          </SelectContent>
        </Select>
      </div>
    </aside>
  )
}
