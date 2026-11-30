'use client'

import type { MarketView } from '@commerce/core'
import { Earth } from '@commerce/ui/icons'
import StatusChip from '@/components/layout/status-chip'
import { marketsContent } from '@/data/markets'
import { useCopy } from '@/hooks/use-copy'

type MarketNameCellProps = {
  market: MarketView
  /** The store's main domain, which subfolders hang off (`waimers.koomerce.app`). */
  primaryHost: string
  /** How many of its countries no shipping zone with a rate covers: a warning chip when any. */
  unshipped: number
}

/**
 * The Market column of Shopify's list: the globe and the market's name, with our Primary and
 * "without shipping" chips and the address shoppers reach it on underneath.
 */
export default function MarketNameCell({ market: m, primaryHost, unshipped }: MarketNameCellProps) {
  // Hooks
  const copy = useCopy(marketsContent)

  // Render logic
  const reach = m.isPrimary
    ? primaryHost
    : m.subfolder
      ? `${primaryHost}/${m.subfolder}`
      : (m.hostname ?? copy.choice)

  return (
    <span className="flex min-w-0 flex-col text-left">
      <span className="flex min-w-0 items-center gap-2">
        <Earth aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        <span className="truncate font-medium text-ink-strong">{m.name}</span>
        {m.isPrimary ? <StatusChip>{copy.primary}</StatusChip> : null}
        {unshipped > 0 ? (
          <StatusChip tone="attention">{copy.shipping.chip(unshipped)}</StatusChip>
        ) : null}
      </span>
      <span className="truncate pl-6 text-caption text-muted-foreground">{reach}</span>
    </span>
  )
}
