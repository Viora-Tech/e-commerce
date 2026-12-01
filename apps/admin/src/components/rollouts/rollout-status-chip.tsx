'use client'

import type { RolloutView } from '@commerce/core'
import MarketBadge from '@/components/markets/market-badge'
import type { ChipTone } from '@/components/status/tone'
import { rolloutsContent } from '@/data/rollouts'
import { useCopy } from '@/hooks/use-copy'

type RolloutStatus = RolloutView['status']

type RolloutStatusChipProps = {
  status: RolloutStatus
}

const TONE: Record<RolloutStatus, ChipTone> = {
  active: 'success',
  scheduled: 'info',
  paused: 'attention',
  draft: 'info',
  ended: 'neutral',
  archived: 'neutral',
}

/** A rollout's status as Shopify's solid badge: running green, waiting and draft blue (Shopify's draft), paused amber, the rest quiet. */
export default function RolloutStatusChip({ status }: RolloutStatusChipProps) {
  // Hooks
  const copy = useCopy(rolloutsContent)

  return <MarketBadge tone={TONE[status]}>{copy.status[status]}</MarketBadge>
}
