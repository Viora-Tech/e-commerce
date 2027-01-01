'use client'

import { Gift, ShoppingCart, TrendingUp } from '@commerce/ui/icons'
import LoadFailedState from '@/components/apps/shared/load-failed-state'
import Link from '@/components/layout/link'
import SectionHead from '@/components/layout/section-head'
import StatStrip from '@/components/layout/stat-strip'
import { TILE } from '@/components/status/tile-tone'
import { cartUpsellContent } from '@/data/cart-upsell'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import type { HomeRange } from '@/lib/home-range'
import { rangeInstants } from '@/lib/loyalty-insights'
import { routes } from '@/lib/routes'

type HomeEarningsProps = {
  range: HomeRange
}

/** Percent change, or null when the earlier period had nothing to compare with. */
function change(now: number, before: number): number | null {
  if (before === 0) return now === 0 ? 0 : null
  return Math.round(((now - before) / before) * 100)
}

/** Added revenue from one source in a period. */
const sourceRevenue = (
  rows: readonly { source: string; revenuePaise: number }[],
  source: string,
): number => rows.find((r) => r.source === source)?.revenuePaise ?? 0

/**
 * Upcart's "Live carts" row, in our words: what the cart's offers earned in the picked period.
 * Upsell revenue (every add except add-ons), add-ons revenue and the orders that took an offer,
 * each against the period before with a small trend line. Cancelled orders never count.
 */
export default function HomeEarnings({ range }: HomeEarningsProps) {
  // Hooks
  const { home: copy } = useCopy(cartUpsellContent)
  const f = useFormat()
  const state = useLoad(
    () => api.cartUpsell.analytics(rangeInstants(range)),
    [range.from, range.to],
  )

  // Early returns
  const head = (
    <SectionHead
      title={copy.earnings}
      action={
        <Link
          href={routes.apps.page('cart-upsell', 'analytics')}
          className="text-body text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
        >
          {copy.viewAnalytics}
        </Link>
      }
    />
  )
  if (state.failed) {
    return (
      <section className="flex flex-col gap-3">
        {head}
        <LoadFailedState
          heading={copy.earningsFailed}
          failed={state.failed}
          onRetry={state.retry}
        />
      </section>
    )
  }

  // Render logic
  const cur = state.data?.current
  const prev = state.data?.previous
  const tiles =
    cur && prev
      ? [
          {
            id: 'upsells',
            icon: TrendingUp,
            tone: TILE.money,
            label: copy.tiles.upsells,
            now: cur.total.revenuePaise - sourceRevenue(cur.bySource, 'addon'),
            before: prev.total.revenuePaise - sourceRevenue(prev.bySource, 'addon'),
            spark: cur.days.map((d) => d.revenuePaise - d.addonRevenuePaise),
            money: true,
          },
          {
            id: 'addons',
            icon: Gift,
            tone: TILE.gifts,
            label: copy.tiles.addons,
            now: sourceRevenue(cur.bySource, 'addon'),
            before: sourceRevenue(prev.bySource, 'addon'),
            spark: cur.days.map((d) => d.addonRevenuePaise),
            money: true,
          },
          {
            id: 'orders',
            icon: ShoppingCart,
            tone: TILE.carts,
            label: copy.tiles.orders,
            now: cur.total.orders,
            before: prev.total.orders,
            spark: cur.days.map((d) => d.orders),
            money: false,
          },
        ].map((t) => ({
          id: t.id,
          label: t.label,
          icon: t.icon,
          tone: t.tone,
          value: t.money ? f.moneyWhole(t.now) : f.number(t.now),
          trend: change(t.now, t.before),
          trendNote: copy.vsBefore,
          spark: t.spark.length > 1 ? t.spark : undefined,
        }))
      : []

  return (
    <section className="flex flex-col gap-3">
      {head}
      <StatStrip tiles={tiles} loading={!cur} placeholders={3} columns={3} />
    </section>
  )
}
