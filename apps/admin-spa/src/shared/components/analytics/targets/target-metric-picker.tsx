'use client'

import {
  SUGGESTED_TARGET_METRICS,
  TARGET_METRIC_GROUPS,
  type TargetMetric,
} from '@commerce/core/home-metrics'
import { CheckIcon, ChevronDown } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import { Popover, PopoverContent, PopoverTrigger } from '@commerce/ui/shadcn/popover'
import { useState } from 'react'
import SearchField from '@/components/fields/search-field'
import { METRIC_META } from '@/components/home/analytics/metric-meta'
import EmptyState from '@/components/layout/empty-state'
import { analyticsTargetsContent } from '@/data/analytics-targets'
import { homePageContent } from '@/data/home'
import { useCopy } from '@/hooks/use-copy'

type TargetMetricPickerProps = {
  id: string
  value: TargetMetric | null
  onChange: (metric: TargetMetric) => void
  invalid?: boolean
}

type Group = { key: string; title: string; metrics: readonly TargetMetric[] }

/**
 * Create target's Metric field: a box that opens a searchable list, "Suggested metrics" first,
 * then Sales, Orders, Customers and Sessions, as Shopify lists them. Every metric is one the
 * dashboard already computes.
 */
export default function TargetMetricPicker({
  id,
  value,
  onChange,
  invalid,
}: TargetMetricPickerProps) {
  // Hooks
  const copy = useCopy(analyticsTargetsContent)
  const home = useCopy(homePageContent)
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')

  // Event handlers
  const handlePick = (metric: TargetMetric) => {
    onChange(metric)
    setOpen(false)
    setQuery('')
  }

  // Render logic
  const label = (m: TargetMetric) => home.sales.metrics[m]
  const q = query.trim().toLowerCase()
  const groups: Group[] = [
    { key: 'suggested', title: copy.suggestedMetrics, metrics: SUGGESTED_TARGET_METRICS },
    ...Object.entries(TARGET_METRIC_GROUPS).map(([key, metrics]) => ({
      key,
      title: copy.groups[key as keyof typeof TARGET_METRIC_GROUPS],
      metrics,
    })),
  ]
    .map((g) => ({ ...g, metrics: g.metrics.filter((m) => label(m).toLowerCase().includes(q)) }))
    .filter((g) => g.metrics.length > 0)

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        id={id}
        aria-invalid={invalid || undefined}
        className="flex h-8 w-full items-center justify-between gap-2 rounded-lg border border-input bg-transparent px-2.5 text-left text-body transition-colors hover:bg-muted/50 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none aria-invalid:border-destructive"
      >
        <span className={cn('truncate', !value && 'text-muted-foreground')}>
          {value ? label(value) : copy.metricPlaceholder}
        </span>
        <ChevronDown className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      </PopoverTrigger>
      <PopoverContent align="start" className="w-(--anchor-width) min-w-72 gap-2 p-2">
        <SearchField
          size="sm"
          type="text"
          autoFocus
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={copy.searchMetrics}
          aria-label={copy.searchMetrics}
        />
        {groups.length === 0 ? (
          <EmptyState variant="plain" size="sm" className="px-1" body={copy.noMetric} />
        ) : (
          <div className="flex max-h-80 flex-col gap-2 overflow-y-auto">
            {groups.map((g) => (
              <div key={g.key} className="flex flex-col gap-0.5">
                <p className="px-2 pt-1 text-caption font-medium text-muted-foreground">
                  {g.title}
                </p>
                {g.metrics.map((m) => {
                  const Icon = METRIC_META[m].icon
                  return (
                    <button
                      key={m}
                      type="button"
                      onClick={() => handlePick(m)}
                      className={cn(
                        'flex h-8 w-full items-center gap-2 rounded-sm px-2 text-left text-body transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                        m === value && 'bg-muted font-medium',
                      )}
                    >
                      <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                      <span className="min-w-0 flex-1 truncate">{label(m)}</span>
                      {m === value ? (
                        <CheckIcon className="size-4 shrink-0" aria-hidden="true" />
                      ) : null}
                    </button>
                  )
                })}
              </div>
            ))}
          </div>
        )}
      </PopoverContent>
    </Popover>
  )
}
