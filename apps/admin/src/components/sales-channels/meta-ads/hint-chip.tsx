'use client'

import type { BudgetHint } from '@commerce/core'
import StatusChip from '@/components/layout/status-chip'
import { metaAdsContent } from '@/data/meta-ads'
import { useCopy } from '@/hooks/use-copy'
import { HINT_TONE } from '@/lib/meta-ads'

type HintChipProps = { hint: BudgetHint }

/** Raise (green), Keep, Lower (red) or No data: the words always beside the colour. */
export default function HintChip({ hint }: HintChipProps) {
  // Hooks
  const { hints: copy } = useCopy(metaAdsContent)

  // Render logic
  return <StatusChip tone={HINT_TONE[hint]}>{copy.badge[hint]}</StatusChip>
}
