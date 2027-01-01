'use client'

import HelpTip from '@/components/apps/cart-upsell/help-tip'
import StatStrip from '@/components/layout/stat-strip'
import { quantityBreaksContent } from '@/data/quantity-breaks'
import { useCopy, useFormat } from '@/hooks/use-copy'
import type { api } from '@/lib/api-client'
import { changeOf } from './deal-words'

type QuantityBreakStatsStripProps = {
  /** Null while it loads. */
  stats: Awaited<ReturnType<typeof api.quantityBreaks.overview>>['stats'] | null
}

const against = (trend: number | null, trendNote: string, alone: string) =>
  trend === null ? { note: alone } : { trend, trendNote }

/** The four numbers on top of Overview and Deals: the last 30 days against the 30 before. */
export default function QuantityBreakStatsStrip({ stats }: QuantityBreakStatsStripProps) {
  // Hooks
  const { stats: copy } = useCopy(quantityBreaksContent)
  const f = useFormat()

  // Early returns
  if (!stats) return <StatStrip tiles={[]} loading placeholders={4} />

  // Render logic
  const { current: now, previous: before } = stats
  const added = changeOf(now.addedPaise, before.addedPaise)
  const orders = changeOf(now.tierOrders, before.tierOrders)
  const lift = changeOf(now.averageWithPaise, now.averageWithoutPaise)
  const ofOrders = copy.ofOrders(f.number(now.orders))
  const without =
    now.averageWithoutPaise === null
      ? copy.noneWithout
      : copy.without(f.moneyWhole(now.averageWithoutPaise))
  return (
    <StatStrip
      tiles={[
        {
          id: 'added',
          label: (
            <span className="inline-flex items-center gap-1.5">
              {copy.added}
              <HelpTip help={copy.addedHelp} label={copy.addedHelp} />
            </span>
          ),
          value: f.moneyWhole(now.addedPaise),
          ...against(added, copy.vsPrevious, copy.nothingBefore),
        },
        {
          id: 'orders',
          label: copy.orders,
          value: f.number(now.tierOrders),
          ...against(orders, ofOrders, ofOrders),
        },
        {
          id: 'average',
          label: copy.average,
          value: now.averageWithPaise === null ? copy.none : f.moneyWhole(now.averageWithPaise),
          ...against(lift, without, without),
        },
        {
          id: 'takeRate',
          label: copy.takeRate,
          value: now.takeRate === null ? copy.none : `${Math.round(now.takeRate * 100)}%`,
          note: copy.takeRateNote,
        },
      ]}
    />
  )
}
