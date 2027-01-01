'use client'

import type { MarketingOverview } from '@commerce/api'
import { ChevronDown } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@commerce/ui/shadcn/collapsible'
import { useState } from 'react'
import { growthOverviewContent } from '@/data/growth'
import { growthAttributionContent } from '@/data/growth-home'
import { useCopy, useFormat } from '@/hooks/use-copy'
import BestSourceCallout from './best-source-callout'
import FunnelCard from './funnel-card'
import OutcomesCard from './outcomes-card'
import SourceOrChannelCard from './source-or-channel-card'

type AttributionMoreProps = { data: MarketingOverview }

/**
 * Our own reports that Shopify's Attribution page has no card for (sales by source with first-time
 * and returning buyers, the visit-to-order funnel, what marketing earned), folded shut under
 * Shopify's two cards so the page reads like Shopify's and nothing is lost.
 */
export default function AttributionMore({ data }: AttributionMoreProps) {
  // Hooks
  const copy = useCopy(growthAttributionContent.more)
  const report = useCopy(growthOverviewContent)
  const fmt = useFormat()
  const [open, setOpen] = useState(false)

  // Render logic
  const o = data.outcomes
  const bestRow = data.sources.find((r) => r.source === data.bestSource) ?? null

  return (
    <Collapsible open={open} onOpenChange={setOpen} className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3 border-border border-t pt-4">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h2 className="text-body-strong text-foreground">{copy.title}</h2>
          <p className="text-caption text-muted-foreground">{copy.body}</p>
        </div>
        <CollapsibleTrigger render={<Button variant="ghost" size="sm" />}>
          {open ? copy.hide : copy.show}
          <ChevronDown
            aria-hidden="true"
            className={open ? 'rotate-180 transition-transform' : 'transition-transform'}
          />
        </CollapsibleTrigger>
      </div>
      <CollapsibleContent className="flex flex-col gap-6">
        <SourceOrChannelCard
          sources={data.sources}
          channels={data.channels}
          campaigns={data.campaigns}
        />
        <FunnelCard funnel={data.funnel} />
        {bestRow ? (
          <div className="grid grid-cols-1 items-stretch gap-6 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
            <OutcomesCard outcomes={o} />
            <BestSourceCallout source={bestRow} />
          </div>
        ) : (
          <OutcomesCard outcomes={o} />
        )}
        <p className="text-caption text-muted-foreground">
          {report.outcomes.summary(
            fmt.money(o.earnedPaise),
            report.outcomes.periods[data.range.key] ?? report.outcomes.periods.custom ?? '',
          )}
        </p>
      </CollapsibleContent>
    </Collapsible>
  )
}
