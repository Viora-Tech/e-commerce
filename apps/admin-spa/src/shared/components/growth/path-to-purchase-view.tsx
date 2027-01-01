'use client'

import { Card } from '@commerce/ui/shadcn/card'
import { growthAttributionContent } from '@/data/growth-home'
import { useCopy } from '@/hooks/use-copy'
import AttributionTile from './attribution-tile'
import MetricLabel from './metric-label'

/** Shopify's three median tiles, in its order. */
const TILES = ['touchpoints', 'timeToPurchase', 'between'] as const

/**
 * Attribution's "Path to purchase" view as Shopify draws it: three median tiles and "Total sales
 * by marketing channel path". We keep one channel per order, not each visit on the way, so the
 * tiles show "-" and the card says plainly that paths are not tracked rather than inventing them.
 */
export default function PathToPurchaseView() {
  // Hooks
  const copy = useCopy(growthAttributionContent.path)

  // Render logic
  return (
    <>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        {TILES.map((id) => (
          <AttributionTile
            key={id}
            label={copy[id].label}
            help={copy[id].help}
            value="-"
            delta={null}
            series={[]}
          />
        ))}
      </div>
      <Card inset={5} gap={3} className="min-w-0">
        <h2>
          <MetricLabel help={copy.table.help} className="text-body-strong text-foreground">
            {copy.table.title}
          </MetricLabel>
        </h2>
        <p className="flex h-96 items-center justify-center px-6 text-center text-body text-muted-foreground">
          {copy.notTracked}
        </p>
      </Card>
    </>
  )
}
