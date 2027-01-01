'use client'

import { ChevronLeftIcon } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import { useSidebar } from '@commerce/ui/shadcn/sidebar'
import { Tooltip, TooltipContent, TooltipTrigger } from '@commerce/ui/shadcn/tooltip'
import Link from '@/components/layout/link'
import { settingsContent } from '@/data/settings'
import { useCopy } from '@/hooks/use-copy'
import { SIDEBAR_CONTROL, SIDEBAR_DURATION, SIDEBAR_LABEL } from '@/lib/sidebar-motion'
import SettingsSearch from './settings-search'

type SettingsRailHeaderProps = {
  /** The admin page to go back to (`useSettingsExit`). */
  exitHref: string
}

const ROW =
  'flex h-9 w-full min-w-0 items-center gap-2 overflow-hidden rounded-[0.375rem] px-2 text-body font-semibold text-sidebar-foreground transition-colors hover:bg-sidebar-accent/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&_svg]:size-4 [&_svg]:shrink-0'

/**
 * Top of the sidebar while Settings is open (Shopify's settings mode): "‹ Settings" leads back to
 * the page you came from, and the settings search sits under it. On the collapsed rail only the
 * back arrow shows, named in a tooltip.
 */
export default function SettingsRailHeader({ exitHref }: SettingsRailHeaderProps) {
  // Hooks
  const copy = useCopy(settingsContent)
  const { state, isMobile } = useSidebar()

  // Render logic
  const link = (
    <Link href={exitHref} aria-label={copy.nav.exit} className={ROW}>
      <ChevronLeftIcon aria-hidden="true" />
      <span className={cn('min-w-0 flex-1 truncate', SIDEBAR_LABEL)}>{copy.nav.title}</span>
    </Link>
  )

  return (
    <div className={cn('flex flex-col gap-1.5', SIDEBAR_DURATION)}>
      {state === 'collapsed' && !isMobile ? (
        <Tooltip>
          <TooltipTrigger render={link} />
          <TooltipContent side="right" sideOffset={8}>
            {copy.nav.exit}
          </TooltipContent>
        </Tooltip>
      ) : (
        link
      )}
      <div className={SIDEBAR_CONTROL}>
        <SettingsSearch />
      </div>
    </div>
  )
}
