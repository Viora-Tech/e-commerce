'use client'

import type { CartUpsellPeriod } from '@commerce/core'
import { BarChart3, Download, Eye, ShoppingCart, TrendingUp } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { useState } from 'react'
import GrowthTrendPlot from '@/components/growth/growth-trend-plot'
import { TILE } from '@/components/status/tile-tone'
import { cartUpsellAnalyticsContent } from '@/data/cart-upsell-analytics'
import { useCopy, useFormat } from '@/hooks/use-copy'
import TileTitle from './tile-title'

type AnalyticsChartsProps = {
  current: CartUpsellPeriod
  /** The period to compare with, or null for "Compare: none". */
  previous: CartUpsellPeriod | null
  onDownload: () => void
}

type Chip = 'addons' | 'upsells'

const CHIPS: Chip[] = ['addons', 'upsells']
const CARD = 'flex flex-col gap-3 rounded-xl border border-line bg-card p-4'

/** Percent change, or null without a base. */
function change(now: number, before: number): string | null {
  if (before <= 0) return null
  const pct = Math.round(((now - before) / before) * 100)
  return `${pct > 0 ? '+' : ''}${pct}%`
}

const rate = (orders: number, opens: number): number => (opens > 0 ? (orders / opens) * 100 : 0)

/**
 * Upcart's analytics column: Revenue (total, Add-ons and Upsells filter chips, download, a
 * line per day with the compared period dashed), then Cart opens and Orders with a cart add,
 * then Conversion rate with its own line.
 */
export default function AnalyticsCharts({ current, previous, onDownload }: AnalyticsChartsProps) {
  // Hooks
  const copy = useCopy(cartUpsellAnalyticsContent)
  const f = useFormat()
  const [chips, setChips] = useState<Set<Chip>>(new Set(CHIPS))

  // Helpers
  const pick = (d: CartUpsellPeriod['days'][number]) =>
    (chips.has('addons') ? d.addonRevenuePaise : 0) +
    (chips.has('upsells') ? d.revenuePaise - d.addonRevenuePaise : 0)
  const sum = (p: CartUpsellPeriod) => p.days.reduce((n, d) => n + pick(d), 0)
  const label = (day: string) => f.day(`${day}T00:00:00+05:30`)
  const series = (name: string) => [
    { key: 'now', label: name, color: 'var(--chart-1)' },
    ...(previous ? [{ key: 'before', label: name, color: 'var(--chart-2)', dashed: true }] : []),
  ]
  const delta = (now: number, before: number | undefined) => {
    const c = before === undefined ? null : change(now, before)
    return c ? <span className="text-caption text-muted-foreground">{copy.vsBefore(c)}</span> : null
  }

  // Event handlers
  const handleChip = (c: Chip) => {
    const next = new Set(chips)
    if (next.has(c)) next.delete(c)
    else next.add(c)
    setChips(next)
  }

  // Render logic
  const revenuePoints = current.days.map((d, i) => ({
    label: label(d.day),
    now: pick(d),
    before: previous?.days[i] ? pick(previous.days[i]) : 0,
  }))
  const ratePoints = current.days.map((d, i) => {
    const p = previous?.days[i]
    return {
      label: label(d.day),
      now: rate(d.orders, d.opens),
      before: p ? rate(p.orders, p.opens) : 0,
    }
  })
  const total = current.total
  const nowRate = rate(total.orders, total.opens)
  const beforeRate = previous ? rate(previous.total.orders, previous.total.opens) : undefined

  return (
    <div className="flex flex-col gap-4">
      <div className={CARD}>
        <div className="flex items-start justify-between gap-3">
          <div className="flex flex-col gap-0.5">
            <p className="text-body text-muted-foreground">
              <TileTitle icon={TrendingUp} tone={TILE.money}>
                {copy.revenue.title}
              </TileTitle>
            </p>
            <p className="text-stat-md tabular-nums">{f.moneyWhole(sum(current))}</p>
            {delta(sum(current), previous ? sum(previous) : undefined)}
          </div>
          <Button variant="outline" size="icon-sm" aria-label={copy.download} onClick={onDownload}>
            <Download aria-hidden />
          </Button>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-caption text-muted-foreground">{copy.revenue.filters}</span>
          {CHIPS.map((c) => (
            <button
              key={c}
              type="button"
              aria-pressed={chips.has(c)}
              onClick={() => handleChip(c)}
              className={`rounded-full border px-3 py-1 text-caption font-medium transition-colors ${
                chips.has(c)
                  ? 'border-transparent bg-primary text-primary-foreground'
                  : 'border-line text-muted-foreground hover:bg-muted'
              }`}
            >
              {copy.revenue[c]}
            </button>
          ))}
        </div>
        <div className="h-[14rem]">
          <GrowthTrendPlot
            points={revenuePoints}
            series={series(copy.revenue.title)}
            formatValue={f.moneyCompact}
            emptyNote={copy.emptyChart}
          />
        </div>
        <p className="text-caption text-muted-foreground">{copy.revenue.help}</p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className={CARD}>
          <p className="text-body text-muted-foreground">
            <TileTitle icon={Eye} tone={TILE.carts}>
              {copy.opens}
            </TileTitle>
          </p>
          <p className="text-stat-md tabular-nums">{f.number(total.opens)}</p>
          {delta(total.opens, previous?.total.opens)}
        </div>
        <div className={CARD}>
          <p className="text-body text-muted-foreground">
            <TileTitle icon={ShoppingCart} tone={TILE.orders}>
              {copy.checkouts}
            </TileTitle>
          </p>
          <p className="text-stat-md tabular-nums">{f.number(total.orders)}</p>
          {delta(total.orders, previous?.total.orders)}
        </div>
      </div>
      <div className={CARD}>
        <div className="flex items-start justify-between gap-3">
          <div className="flex flex-col gap-0.5">
            <p className="text-body text-muted-foreground">
              <TileTitle icon={BarChart3} tone={TILE.carts}>
                {copy.conversion}
              </TileTitle>
            </p>
            <p className="text-stat-md tabular-nums">{nowRate.toFixed(2)}%</p>
            {delta(nowRate, beforeRate)}
          </div>
          <Button variant="outline" size="icon-sm" aria-label={copy.download} onClick={onDownload}>
            <Download aria-hidden />
          </Button>
        </div>
        <div className="h-[12rem]">
          <GrowthTrendPlot
            points={ratePoints}
            series={series(copy.conversion)}
            formatValue={(n) => `${n.toFixed(1)}%`}
            emptyNote={copy.emptyChart}
          />
        </div>
        <p className="text-caption text-muted-foreground">{copy.conversionHelp}</p>
      </div>
    </div>
  )
}
