'use client'

import type { CampaignSummary } from '@commerce/core'
import { InfoIcon as Info } from '@commerce/ui/icons'
import DataCard from '@/components/layout/data-card'
import Link from '@/components/layout/link'
import { metaAdsContent } from '@/data/meta-ads'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { perRupeeText } from '@/lib/meta-ads'
import { routes } from '@/lib/routes'
import HintChip from './hint-chip'

type BudgetHintsCardProps = { campaigns: CampaignSummary[]; rangeQuery: string }

/** Raise first, then Lower, then Keep; campaigns with too little data are left off. */
const ORDER = { raise: 0, lower: 1, keep: 2, not_enough: 3 } as const

/** "Budget hints" from the last 7 days, one row per campaign (Figma 1428:25331, right column). */
export default function BudgetHintsCard({ campaigns, rangeQuery }: BudgetHintsCardProps) {
  // Hooks
  const copy = useCopy(metaAdsContent)
  const f = useFormat()

  // Helpers
  const body = (c: CampaignSummary) => {
    const v = perRupeeText(c.hintFigures.returnPerRupee, f.money, copy.none)
    if (c.hint === 'raise') return copy.hints.body.raise(v, c.hintFigures.orders)
    if (c.hint === 'keep') return copy.hints.body.keep(v, c.hintFigures.orders)
    if (c.hint === 'lower') return copy.hints.body.lower(v)
    return copy.hints.body.not_enough(c.hintFigures.orders)
  }

  // Render logic
  const shown = campaigns
    .filter((c) => c.hint !== 'not_enough')
    .sort((a, b) => ORDER[a.hint] - ORDER[b.hint])
    .slice(0, 4)

  return (
    <DataCard title={copy.hints.title} flush>
      <ul className="flex flex-col">
        {shown.length === 0 ? (
          <li className="border-hairline border-t px-4 py-3 text-body text-muted-foreground">
            {copy.hints.empty}
          </li>
        ) : (
          shown.map((c) => (
            <li key={c.id} className="flex flex-col gap-1 border-hairline border-t px-4 py-3">
              <div className="flex items-center justify-between gap-3">
                <Link
                  href={`${routes.salesChannels.metaAdsCampaign(c.id)}${rangeQuery}`}
                  className="min-w-0 truncate text-body font-medium text-ink-strong hover:underline"
                >
                  {c.name}
                </Link>
                <HintChip hint={c.hint} />
              </div>
              <p className="text-caption text-muted-foreground">{body(c)}</p>
            </li>
          ))
        )}
        <li className="flex gap-2 border-hairline border-t px-4 py-3 text-caption text-muted-foreground">
          <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          {copy.hints.footer}
        </li>
      </ul>
    </DataCard>
  )
}
