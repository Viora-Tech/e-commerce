import type { ReactNode } from 'react'
import StatusChip from '@/components/layout/status-chip'
import type { ChipTone } from '@/components/status/tone'

type MarketBadgeProps = { tone?: ChipTone; children: ReactNode }

/** Shopify's badge on Markets pages: a solid fill, no dot and no outline ("Region", "Active"). */
export default function MarketBadge({ tone = 'neutral', children }: MarketBadgeProps) {
  return (
    <StatusChip tone={tone} dot={false} className="border-transparent">
      {children}
    </StatusChip>
  )
}
