'use client'

import Link from '@/components/layout/link'
import StatusChip from '@/components/layout/status-chip'
import { quantityBreaksContent } from '@/data/quantity-breaks'
import { useCopy, useFormat } from '@/hooks/use-copy'
import type { api } from '@/lib/api-client'
import { routes } from '@/lib/routes'
import { STATE_TONE, tiersLine } from './deal-words'

type Overview = Awaited<ReturnType<typeof api.quantityBreaks.overview>>

type DealRankingProps = {
  deals: Overview['deals']
  byDeal: Overview['stats']['byDeal']
}

/** Each deal with its orders and what it added in the last 30 days, the best one first. */
export default function DealRanking({ deals, byDeal }: DealRankingProps) {
  // Hooks
  const copy = useCopy(quantityBreaksContent)
  const f = useFormat()

  // Render logic
  const added = (id: string) => byDeal[id]?.addedPaise ?? 0
  const ranked = [...deals].sort((a, b) => added(b.id) - added(a.id))
  return (
    <ul className="flex flex-col divide-y divide-border">
      {ranked.map((d) => {
        const orders = byDeal[d.id]?.orders ?? 0
        return (
          <li key={d.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-3">
            <span className="flex min-w-0 flex-1 basis-56 flex-col">
              <Link
                href={routes.apps.page('quantity-breaks', 'deals', d.id)}
                className="truncate text-body-strong underline-offset-4 hover:underline"
              >
                {d.name}
              </Link>
              <span className="text-caption text-muted-foreground tabular-nums">
                {tiersLine(d.tiers, copy, f)}
              </span>
            </span>
            <StatusChip tone={STATE_TONE[d.state]}>{copy.states[d.state]}</StatusChip>
            <span className="w-24 text-right text-body text-muted-foreground tabular-nums">
              {copy.deal.orders(f.number(orders), orders === 1)}
            </span>
            <span className="w-24 text-right text-body-strong tabular-nums">
              {f.moneyWhole(added(d.id))}
            </span>
          </li>
        )
      })}
    </ul>
  )
}
