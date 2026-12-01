'use client'

import {
  Download,
  ExitFullViewIcon,
  FullViewIcon,
  MoreHorizontal,
  Pencil,
  RefreshCw,
} from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@commerce/ui/shadcn/dropdown-menu'
import { analyticsDashboardContent } from '@/data/analytics-dashboard'
import { analyticsTargetsContent } from '@/data/analytics-targets'
import { useCopy } from '@/hooks/use-copy'

type OverviewMoreMenuProps = {
  autoRefresh: boolean
  onAutoRefresh: () => void
  fullscreen: boolean
  onFullscreen: () => void
  onCustomize: () => void
  onExport: () => void
}

/**
 * The ⋯ next to New exploration, in Shopify's order: Turn on (off) auto-refresh, Expand to (Exit)
 * full screen, Customize; our Export stays last.
 */
export default function OverviewMoreMenu({
  autoRefresh,
  onAutoRefresh,
  fullscreen,
  onFullscreen,
  onCustomize,
  onExport,
}: OverviewMoreMenuProps) {
  // Hooks
  const copy = useCopy(analyticsDashboardContent)
  const t = useCopy(analyticsTargetsContent)

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={copy.more}
        render={<Button variant="outline" size="icon-sm" />}
      >
        <MoreHorizontal aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-52">
        <DropdownMenuItem onClick={onAutoRefresh}>
          <RefreshCw aria-hidden="true" />
          {autoRefresh ? t.menu.autoRefreshOff : t.menu.autoRefreshOn}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={onFullscreen}>
          {fullscreen ? (
            <ExitFullViewIcon aria-hidden="true" />
          ) : (
            <FullViewIcon aria-hidden="true" />
          )}
          {fullscreen ? t.menu.exitFullscreen : t.menu.fullscreen}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={onCustomize}>
          <Pencil aria-hidden="true" />
          {copy.customize}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={onExport}>
          <Download aria-hidden="true" />
          {copy.export}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
