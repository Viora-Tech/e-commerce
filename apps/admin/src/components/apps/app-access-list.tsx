'use client'

import StatusChip from '@/components/layout/status-chip'
import { installedAppsContent } from '@/data/installed-apps'
import { useCopy } from '@/hooks/use-copy'
import { resourceLabel } from '@/lib/app-access'
import type { AppSummary } from '@/lib/app-summary'

type AppAccessListProps = {
  app: AppSummary
}

/**
 * What an app declares it can reach (Figma permissions sheet, "What it can access"): one row per
 * resource: its name and level on one line, the app's reason below at full width. Used by the
 * sheet, the install flow and the listing.
 */
export default function AppAccessList({ app }: AppAccessListProps) {
  // Hooks
  const copy = useCopy(installedAppsContent)

  // Render logic
  return (
    <ul className="flex flex-col divide-y divide-border">
      {app.access.resources.map((r) => (
        <li key={r.resource} className="flex flex-col gap-1 py-2.5 first:pt-0 last:pb-0">
          <div className="flex items-center justify-between gap-3">
            <span className="min-w-0 text-body font-medium text-foreground">
              {resourceLabel(r.resource, copy)}
            </span>
            <StatusChip className="h-5 shrink-0 text-period">{copy.levels[r.level]}</StatusChip>
          </div>
          {r.why ? <p className="text-body text-muted-foreground">{r.why}</p> : null}
        </li>
      ))}
    </ul>
  )
}
