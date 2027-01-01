'use client'

import { ChevronDown } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import { Switch } from '@commerce/ui/shadcn/switch'
import { CHROME_FOCUS, CHROME_META } from '@/lib/customize-chrome'
import AppEmbedIcon from './app-embed-icon'

type AppEmbedHeadProps = {
  appId: string
  /** The embed's name, in bold. */
  label: string
  /** The app it comes from, muted under the name. */
  appName: string
  /** Has settings: the chevron on the left opens them inline. */
  expandable: boolean
  expanded: boolean
  onToggleOpen: () => void
  checked: boolean
  disabled?: boolean | undefined
  switchLabel: string
  onCheckedChange: (on: boolean) => void
}

/**
 * The head of an App embeds row, as Shopify's App embeds list has it: a chevron on the left (down,
 * up while open, frame 79) that opens the embed's settings inline, the app's real logo, the embed's name in bold with the app's
 * name under it, and the switch on the right.
 */
export default function AppEmbedHead({
  appId,
  label,
  appName,
  expandable,
  expanded,
  onToggleOpen,
  checked,
  disabled,
  switchLabel,
  onCheckedChange,
}: AppEmbedHeadProps) {
  // Render logic
  const text = (
    <>
      <AppEmbedIcon appId={appId} size={20} />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-caption font-semibold text-foreground">{label}</span>
        <span className={cn(CHROME_META, 'truncate')}>{appName}</span>
      </span>
    </>
  )

  return (
    <div className="flex items-center gap-2 px-4 py-3">
      {expandable ? (
        <button
          type="button"
          onClick={onToggleOpen}
          aria-expanded={expanded}
          aria-label={label}
          className={cn(
            'flex min-w-0 flex-1 items-center gap-2 rounded-md text-left',
            CHROME_FOCUS,
          )}
        >
          <ChevronDown
            aria-hidden
            className={cn(
              'size-3.5 shrink-0 text-foreground transition-transform duration-150 ease-out motion-reduce:transition-none',
              expanded && 'rotate-180',
            )}
          />
          {text}
        </button>
      ) : (
        <div className="flex min-w-0 flex-1 items-center gap-2 pl-[1.375rem]">{text}</div>
      )}
      <Switch
        checked={checked}
        disabled={disabled}
        onCheckedChange={onCheckedChange}
        aria-label={switchLabel}
      />
    </div>
  )
}
