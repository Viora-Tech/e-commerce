'use client'

import type { WebPerformance, WebVitalRating, WebVitalSummary } from '@commerce/core'
import { CalendarIcon, ChevronLeftIcon, ChevronRightIcon } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import { Button } from '@commerce/ui/shadcn/button'
import { useRef } from 'react'
import StatusChip from '@/components/layout/status-chip'
import type { ChipTone } from '@/components/status/tone'
import { themesContent } from '@/data/themes'
import { useCopy } from '@/hooks/use-copy'

type WebPerformanceStripProps = {
  data: WebPerformance
}

const TONE: Record<WebVitalRating, ChipTone> = {
  good: 'success',
  'needs-work': 'attention',
  poor: 'danger',
}

/** 2.1 s, 180 ms, 0.04: each metric in the unit Google reports it in. */
function formatValue(metric: WebVitalSummary['metric'], value: number): string {
  if (metric === 'CLS') return value.toFixed(2)
  if (metric === 'LCP') return `${(value / 1000).toFixed(1)} s`
  return `${Math.round(value)} ms`
}

const CELL = 'flex shrink-0 flex-col justify-center gap-1 border-l border-border px-5 py-3'

/**
 * Online store › Themes: real shoppers' page speed as Shopify's strip at the top of the page
 * (owner's screenshot, 1 Dec 2026): a period pill, then one cell per metric (LCP, INP, CLS at the
 * 75th percentile with Google's Good / Needs work / Poor band) and page loads by device, in one
 * row that scrolls sideways on a narrow screen. A metric without enough readings shows "—".
 */
export default function WebPerformanceStrip({ data }: WebPerformanceStripProps) {
  // Hooks
  const copy = useCopy(themesContent.performance)
  const scroller = useRef<HTMLDivElement>(null)

  // Event handlers
  // Shopify's ‹ › on hover: slide the stats a cell's width at a time.
  const handleScroll = (dir: -1 | 1) =>
    scroller.current?.scrollBy({ left: dir * 240, behavior: 'smooth' })

  // Render logic
  const devices = [
    { key: 'mobile', label: copy.mobile, loads: data.pageLoads.mobile, bar: 'bg-primary' },
    { key: 'desktop', label: copy.desktop, loads: data.pageLoads.desktop, bar: 'bg-chart-2' },
  ]

  return (
    <section
      aria-label={copy.heading}
      title={data.ready ? copy.body(data.windowDays) : copy.collectingBody}
      className="group/strip relative flex items-stretch rounded-xl border border-border bg-card shadow-xs"
    >
      <div ref={scroller} className="no-scrollbar flex min-w-0 flex-1 overflow-x-auto">
        <div className="flex shrink-0 items-center gap-2 px-5 py-3 text-body text-foreground">
          <CalendarIcon aria-hidden="true" className="size-4 text-muted-foreground" />
          {copy.days(data.windowDays)}
        </div>
        {data.metrics.map((m) => (
          <div key={m.metric} className={CELL}>
            <span
              title={copy.hints[m.metric]}
              className="w-fit text-body font-semibold text-ink-strong underline decoration-dotted decoration-muted-foreground/60 underline-offset-4"
            >
              {copy.short[m.metric]}
            </span>
            <span className="flex items-center gap-2 whitespace-nowrap">
              <span className="text-body font-medium text-ink-strong tabular-nums">
                {m.p75 === null ? '—' : formatValue(m.metric, m.p75)}
              </span>
              {m.rating ? (
                <StatusChip tone={TONE[m.rating]}>{copy.ratings[m.rating]}</StatusChip>
              ) : null}
            </span>
          </div>
        ))}
        <div className={CELL}>
          <span className="w-fit text-body font-semibold text-ink-strong underline decoration-dotted decoration-muted-foreground/60 underline-offset-4">
            {copy.devices}
          </span>
          <span className="flex items-center gap-4 whitespace-nowrap">
            {devices.map((d) => (
              <span key={d.key} className="flex flex-col gap-0.5">
                <span className="text-body text-foreground">
                  <span className="font-medium text-ink-strong tabular-nums">{d.loads}</span>{' '}
                  {d.label}
                </span>
                <span className={cn('h-0.5 w-full rounded-full', d.bar)} aria-hidden="true" />
              </span>
            ))}
          </span>
        </div>
        {data.ready ? null : (
          <div className={cn(CELL, 'justify-center')}>
            <StatusChip tone="info">{copy.collecting}</StatusChip>
          </div>
        )}
      </div>
      {/* The room on the right holds Shopify's ‹ › arrows, shown on hover (owner, 2 Dec 2026). */}
      <div className="flex w-20 shrink-0 items-center justify-end gap-1 pr-3 opacity-0 transition-opacity group-hover/strip:opacity-100 focus-within:opacity-100">
        <Button
          type="button"
          variant="outline"
          size="icon"
          className="size-7 rounded-full"
          aria-label={copy.scrollBack}
          onClick={() => handleScroll(-1)}
        >
          <ChevronLeftIcon aria-hidden="true" />
        </Button>
        <Button
          type="button"
          variant="outline"
          size="icon"
          className="size-7 rounded-full"
          aria-label={copy.scrollOn}
          onClick={() => handleScroll(1)}
        >
          <ChevronRightIcon aria-hidden="true" />
        </Button>
      </div>
    </section>
  )
}
