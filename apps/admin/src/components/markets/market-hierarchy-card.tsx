'use client'

import { InfoIcon, Store } from '@commerce/ui/icons'
import DataCard from '@/components/layout/data-card'
import { marketsContent } from '@/data/markets'
import { useCopy } from '@/hooks/use-copy'

type MarketHierarchyCardProps = {
  /** The market's name, drawn in its node; empty on a market not saved yet. */
  name: string
  /** False on New market: "Save to show market hierarchy" instead of the parent. */
  saved: boolean
}

/**
 * The side column's top of Shopify's market page: a small dotted-grid picture of the store
 * default linked to this market, then "Parent market: Store default" (every market's parent here;
 * there are no nested markets).
 */
export default function MarketHierarchyCard({ name, saved }: MarketHierarchyCardProps) {
  // Hooks
  const copy = useCopy(marketsContent)

  // Render logic
  const p = copy.page

  return (
    <div className="flex flex-col gap-3">
      <div
        role="img"
        aria-label={saved ? p.hierarchy(name) : p.saveToShow}
        className="flex h-28 items-center justify-center rounded-xl border border-border bg-muted/40 bg-[radial-gradient(var(--color-border)_0.0625rem,transparent_0.0625rem)] bg-size-[0.75rem_0.75rem]"
      >
        <span className="flex size-6 items-center justify-center rounded-full border border-border bg-card text-muted-foreground">
          <Store aria-hidden="true" className="size-3.5" />
        </span>
        <span className="h-px w-8 bg-muted-foreground/60" />
        <span className="flex h-7 max-w-32 min-w-16 items-center justify-center truncate rounded-lg border border-border bg-card px-2 text-caption font-medium text-ink-strong shadow-xs">
          {saved ? name : ''}
        </span>
      </div>
      {saved ? (
        <DataCard title={p.parent} bodyClassName="flex items-center gap-2 text-body">
          <Store aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          {p.storeDefault}
        </DataCard>
      ) : (
        <p className="flex items-center gap-1.5 text-caption text-muted-foreground">
          <InfoIcon aria-hidden="true" className="size-4 shrink-0" />
          {p.saveToShow}
        </p>
      )}
    </div>
  )
}
