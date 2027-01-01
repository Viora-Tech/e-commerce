'use client'

import { ChevronUpIcon } from '@commerce/ui/icons'
import Link from '@/components/layout/link'
import { navigationContent } from '@/data/navigation'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { routes } from '@/lib/routes'
import { SIDEBAR_BLOCK } from '@/lib/sidebar-motion'

/** `feePercent` is charged on each order past `limit` (0 on Scale); `planName` is the next plan up, null on Scale. */
export type SidebarUsage = {
  used: number
  limit: number
  feePercent: string
  planName: string | null
}

type SidebarUsageCardProps = {
  usage: SidebarUsage
}

/** "Orders this month · 142 of 1,000" with a thin bar and the plan nudge, above the user row. */
export default function SidebarUsageCard({ usage }: SidebarUsageCardProps) {
  // Hooks
  const copy = useCopy(navigationContent)
  const format = useFormat()

  // Render logic
  const percent = usage.limit > 0 ? Math.min(100, Math.round((usage.used / usage.limit) * 100)) : 0
  // At 80% of the included orders the card warns; from 100% it says what each order costs.
  const charges = usage.feePercent !== '0'
  const warning =
    !charges || percent < 80
      ? null
      : usage.used >= usage.limit
        ? copy.usage.feeAfter(usage.feePercent)
        : copy.usage.nearLimit(format.number(usage.limit - usage.used))

  return (
    <div className={`flex flex-col gap-0.5 ${SIDEBAR_BLOCK}`}>
      {/* Figma "Usage card": depth/card, radius 10, 12px inset, an 8px bar on the primary. */}
      <div className="flex flex-col gap-2 rounded-md surface-card p-3">
        <p className="text-caption leading-5 font-medium text-foreground">{copy.usage.title}</p>
        <div
          role="progressbar"
          aria-label={copy.usage.title}
          aria-valuemin={0}
          aria-valuemax={usage.limit}
          aria-valuenow={usage.used}
          className="h-2 overflow-hidden rounded-full bg-primary/20"
        >
          <div className="h-full rounded-full bg-primary" style={{ width: `${percent}%` }} />
        </div>
        <p className="text-period text-muted-foreground tabular-nums">
          {copy.usage.of(format.number(usage.used), format.number(usage.limit))}
        </p>
        {warning ? (
          <p className="text-period text-warning-foreground dark:text-warning">{warning}</p>
        ) : null}
      </div>
      {usage.planName ? (
        <Link
          href={routes.settings.plan()}
          className="flex h-7 items-center gap-1.5 rounded-sm pt-2 pb-1 pl-2 text-period text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <ChevronUpIcon className="size-3.5 shrink-0" aria-hidden />
          {copy.usage.moreRoom(usage.planName)}
        </Link>
      ) : null}
    </div>
  )
}
