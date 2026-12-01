'use client'

import type { MarketView } from '@commerce/core'
import { Earth } from '@commerce/ui/icons'
import StatusChip from '@/components/layout/status-chip'
import { marketsContent } from '@/data/markets'
import { useCopy } from '@/hooks/use-copy'

type MarketNameCellProps = {
  market: MarketView
  /** How many of its countries no shipping zone with a rate covers: a warning chip when any. */
  unshipped: number
}

/**
 * The Market column of Shopify's list: the globe and the market's name, nothing under it. Our
 * one addition is the "without shipping" chip, since shoppers there cannot check out.
 */
export default function MarketNameCell({ market: m, unshipped }: MarketNameCellProps) {
  // Hooks
  const copy = useCopy(marketsContent)

  return (
    <span className="flex min-w-0 items-center gap-2">
      <Earth aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      <span className="truncate text-ink-strong">{m.name}</span>
      {unshipped > 0 ? (
        <StatusChip tone="attention">{copy.shipping.chip(unshipped)}</StatusChip>
      ) : null}
    </span>
  )
}
