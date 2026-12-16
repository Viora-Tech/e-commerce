'use client'

import { CheckIcon, WifiOff } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import { customizeContent } from '@/data/customize'
import { useCopy } from '@/hooks/use-copy'
import type { Connection } from '@/lib/use-connection'

type ConnectionNoticeProps = { connection: Connection }

/**
 * The line under the top bar while there is no connection (Figma "Editor sidebars · Shopify copy",
 * frame 91): grey while offline, green for three seconds once back. Editing goes on throughout.
 */
export default function ConnectionNotice({ connection }: ConnectionNoticeProps) {
  // Hooks
  const copy = useCopy(customizeContent.connection)

  // Early returns
  if (connection === 'online') return null

  // Render logic
  const offline = connection === 'offline'
  const Icon = offline ? WifiOff : CheckIcon

  return (
    <div
      role="status"
      className={cn(
        'flex min-h-9 shrink-0 items-center gap-2.5 border-t px-4 py-1.5 text-caption',
        offline
          ? 'border-border bg-muted text-foreground'
          : 'border-success-border bg-success-soft text-success',
      )}
    >
      <Icon aria-hidden className="size-4 shrink-0" />
      <p className="min-w-0 flex-1">{offline ? copy.offline : copy.back}</p>
    </div>
  )
}
