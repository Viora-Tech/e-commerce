'use client'

import { BadgePercent } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import DataCard from '@/components/layout/data-card'
import IconBadge from '@/components/layout/icon-badge'
import Link from '@/components/layout/link'
import { TILE } from '@/components/status/tile-tone'
import { cartUpsellContent } from '@/data/cart-upsell'
import { useCopy } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'

const MANAGER = ['cart-upsell']
const VIEW_HREF = '/discounts?app=cart-upsell'

/** How many discounts the app made, and how many of them are switched on now. */
async function counts(): Promise<{ live: number; off: number }> {
  const [all, live] = await Promise.all([
    api.discounts.list({ page: 1, perPage: 1, managedBy: MANAGER }),
    api.discounts.list({ page: 1, perPage: 1, managedBy: MANAGER, lifecycle: 'active' }),
  ])
  return { live: live.total, off: Math.max(0, all.total - live.total) }
}

/**
 * Upcart's Discounts card: the discounts this app makes for its rewards and offers ("2 live,
 * 1 off") with View discounts, which opens the Discounts list filtered to this app's.
 */
export default function HomeDiscountsCard() {
  // Hooks
  const { home: copy } = useCopy(cartUpsellContent)
  const state = useLoad(counts)

  // Render logic
  return (
    <DataCard>
      <div className="flex flex-wrap items-center gap-3">
        <IconBadge icon={BadgePercent} tone={TILE.discounts} size="sm" />
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <p className="flex flex-wrap items-baseline gap-2">
            <span className="text-body-strong">{copy.discountsTitle}</span>
            {state.data ? (
              <span className="text-caption text-muted-foreground tabular-nums">
                ({copy.discountsCount(state.data.live, state.data.off)})
              </span>
            ) : null}
          </p>
          <p className="text-caption text-muted-foreground">{copy.discountsBody}</p>
        </div>
        <Button size="sm" variant="outline" nativeButton={false} render={<Link href={VIEW_HREF} />}>
          {copy.viewDiscounts}
        </Button>
      </div>
    </DataCard>
  )
}
