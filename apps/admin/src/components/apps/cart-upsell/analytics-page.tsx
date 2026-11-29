'use client'

import type { CartUpsellPeriod, FunnelCounts } from '@commerce/core'
import { Button } from '@commerce/ui/shadcn/button'
import { ToggleGroup, ToggleGroupItem } from '@commerce/ui/shadcn/toggle-group'
import { useState } from 'react'
import { toast } from 'sonner'
import LoadFailedState from '@/components/apps/shared/load-failed-state'
import DataCard from '@/components/layout/data-card'
import PageHeader from '@/components/layout/page-header'
import SectionPageSkeleton from '@/components/layout/section-page-skeleton'
import { cartUpsellExtrasContent } from '@/data/cart-upsell-extras'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import { downloadCsv } from '@/lib/csv'
import AnalyticsTables from './analytics-tables'

const HOME = '/apps/cart-upsell'
const RANGES = ['7', '30', '90'] as const
type Range = (typeof RANGES)[number]

/** The period ending now, `days` long. */
function rangeOf(days: number): { from: Date; to: Date } {
  const to = new Date()
  return { from: new Date(to.getTime() - days * 86_400_000), to }
}

/** Change against the previous period as `+12%`, or null without a base. */
function change(now: number, before: number): string | null {
  if (before <= 0) return null
  const pct = Math.round(((now - before) / before) * 100)
  return `${pct > 0 ? '+' : ''}${pct}%`
}

const FUNNEL: (keyof FunnelCounts)[] = ['opens', 'upsellViews', 'adds', 'orders', 'revenuePaise']

/**
 * The app's analytics: the funnel (drawer opens, upsell views, adds, orders with an add) and the
 * revenue the adds brought, each against the previous period of the same length, then added
 * revenue per source, per A/B version and per day, and a CSV export.
 */
export default function CartUpsellAnalyticsPage() {
  // Hooks
  const { analytics: copy } = useCopy(cartUpsellExtrasContent)
  const format = useFormat()
  const [range, setRange] = useState<Range>('30')
  const state = useLoad(() => api.cartUpsell.analytics(rangeOf(Number(range))), [range])

  // Helpers
  const labelOf = (k: keyof FunnelCounts): string => (k === 'revenuePaise' ? copy.revenue : copy[k])
  const show = (k: keyof FunnelCounts, n: number) =>
    k === 'revenuePaise' ? format.moneyWhole(n) : format.number(n)

  // Event handlers
  const handleRange = (v: string[]) => {
    const next = v[0]
    if (next === '7' || next === '30' || next === '90') setRange(next)
  }

  const handleExport = async () => {
    try {
      const { csv } = await api.cartUpsell.analyticsCsv(rangeOf(Number(range)))
      downloadCsv(`cart-drawer-${range}-days.csv`, csv)
    } catch {
      toast.error(copy.exportFailed)
    }
  }

  // Early returns
  if (state.failed) {
    return (
      <div className="flex flex-col gap-4">
        <PageHeader title={copy.title} back={{ label: copy.back, href: HOME }} />
        <LoadFailedState
          size="page"
          heading={copy.loadFailed}
          failed={state.failed}
          onRetry={state.retry}
        />
      </div>
    )
  }

  // Render logic
  const current: CartUpsellPeriod | undefined = state.data?.current
  const previous = state.data?.previous
  return (
    <div className="mx-auto flex w-full max-w-[60rem] flex-col gap-5">
      <PageHeader
        title={copy.title}
        summary={copy.summary}
        back={{ label: copy.back, href: HOME }}
        actions={
          <div className="flex items-center gap-2">
            <ToggleGroup
              variant="segmented"
              aria-label={copy.range}
              value={[range]}
              onValueChange={handleRange}
            >
              {RANGES.map((r) => (
                <ToggleGroupItem key={r} value={r} className="px-3">
                  {copy.ranges[r]}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
            <Button variant="outline" onClick={handleExport}>
              {copy.export}
            </Button>
          </div>
        }
      />
      {!current || !previous ? (
        <SectionPageSkeleton cards={2} title={copy.title} />
      ) : (
        <>
          <DataCard title={copy.funnel}>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
              {FUNNEL.map((k) => {
                const delta = change(current.total[k], previous.total[k])
                return (
                  <div key={k} className="flex flex-col gap-1 rounded-lg border border-line p-3">
                    <span className="text-caption text-muted-foreground">{labelOf(k)}</span>
                    <span className="text-stat-md tabular-nums">{show(k, current.total[k])}</span>
                    <span className="text-caption text-muted-foreground">
                      {delta ? copy.vs(delta) : copy.noChange}
                    </span>
                  </div>
                )
              })}
            </div>
            <p className="mt-3 text-caption text-muted-foreground">{copy.revenueHelp}</p>
          </DataCard>
          <AnalyticsTables period={current} />
        </>
      )}
    </div>
  )
}
