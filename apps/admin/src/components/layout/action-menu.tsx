'use client'

import { ChevronDown, type IconComponent, MoreHorizontal, MoreVertical } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import { Button } from '@commerce/ui/shadcn/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@commerce/ui/shadcn/dropdown-menu'
import { Spinner } from '@commerce/ui/shadcn/spinner'
import { Fragment, type ReactElement, type ReactNode, useState } from 'react'
import Link from '@/components/layout/link'
import { actionMenuContent } from '@/data/action-menu'
import { useCopy } from '@/hooks/use-copy'
import { filterMenuItems } from './action-menu-filter'
import ActionMenuSearch from './action-menu-search'
import TruncatedText from './truncated-text'

export type ActionItem = {
  label: string
  /** A small second line under the label, e.g. why a disabled item is locked. */
  description?: string | null | undefined
  /** A 16px lead icon (Figma row menu). */
  icon?: IconComponent | undefined
  /** Drawn in the icon's place, e.g. an app's own logo under Apps. */
  media?: ReactNode | undefined
  /** Makes the item a link: `Link` for in-app paths, a plain anchor otherwise. */
  href?: string | undefined
  /** Opens in a new browser tab. */
  newTab?: boolean | undefined
  onSelect?: (() => void) | undefined
  destructive?: boolean | undefined
  disabled?: boolean | undefined
  /** Drops the item without the caller building a filtered array. */
  hidden?: boolean | undefined
  /** A rule above this item; destructive items get one automatically. */
  separatorBefore?: boolean | undefined
  /** Starts a titled group (an app's name over its actions), with a rule above unless first. */
  heading?: string | undefined
  /** `compact` menus: a one-line hint in a tooltip on hover, saying what the item does. */
  tip?: string | undefined
  /** A stable key when two items may share a label (e.g. two apps' "Create shipment"). */
  id?: string | undefined
}

type ActionMenuProps = {
  /** The trigger's aria-label, and its visible text for the `button` trigger. */
  label: string
  trigger?: 'kebab' | 'kebab-vertical' | 'button'
  /** `sm` is the 7x7 row/card kebab, `md` the 8x8 one. */
  size?: 'sm' | 'md'
  /** The `button` trigger's height: `default` 2.25rem, `sm` 2rem (a table's bulk bar). */
  buttonSize?: 'default' | 'sm'
  /** Kebabs sit in clickable rows, so their events stay in the menu by default. */
  stopPropagation?: boolean
  align?: 'start' | 'end'
  items: readonly ActionItem[]
  /** `plain` is the bare kebab (hover tint); `bare` takes only `triggerClassName`. */
  variant?: 'plain' | 'ghost' | 'outline' | 'key-neutral' | 'default' | 'bare'
  disabled?: boolean
  /** Swaps the trigger's glyph for a spinner while work is running. */
  loading?: boolean
  triggerClassName?: string
  contentClassName?: string
  /**
   * Default for every menu (owner, 29 Nov 2026; was the order menus only): smaller text and group labels, each item on one
   * line cut with an ellipsis (full text in a tooltip when cut).
   */
  compact?: boolean
  /** Forces the search box with this label; otherwise it shows on its own past SEARCH_FROM items. */
  searchLabel?: string | undefined
  /** Shown when the search matches nothing. */
  noMatchesLabel?: string | undefined
  /** Told when the menu opens or closes (e.g. to ask again for what its items depend on). */
  onOpenChange?: ((open: boolean) => void) | undefined
}

const PLAIN =
  'flex shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50'

/** Menus longer than this get the search box on their own. */
const SEARCH_FROM = 8

function stop(e: { stopPropagation: () => void }) {
  e.stopPropagation()
}

function linkFor(item: ActionItem): ReactElement | undefined {
  const href = item.href
  if (!href) return undefined
  if (item.newTab || !href.startsWith('/')) {
    return <a href={href} {...(item.newTab ? { target: '_blank', rel: 'noreferrer' } : {})} />
  }
  return <Link href={href} />
}

/**
 * The one ⋯ menu: row kebabs, card kebabs and header "More" buttons. Confirm dialogs stay
 * with the caller, which opens its own from `onSelect`.
 */
export default function ActionMenu({
  label,
  trigger = 'kebab',
  size = 'sm',
  buttonSize = 'default',
  stopPropagation = trigger !== 'button',
  align = 'end',
  items,
  variant,
  disabled,
  loading,
  triggerClassName,
  contentClassName,
  onOpenChange,
  compact = true,
  searchLabel,
  noMatchesLabel,
}: ActionMenuProps) {
  // Hooks
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const copy = useCopy(actionMenuContent)

  // Event handlers
  const handleOpenChange = (next: boolean) => {
    setOpen(next)
    if (!next) setQuery('')
    onOpenChange?.(next)
  }

  // Early returns
  if (items.every((item) => item.hidden)) return null

  // Render logic
  const guard = stopPropagation ? stop : undefined
  const shown = items.filter((item) => !item.hidden)
  // Search only when the menu is long (owner, 29 Nov 2026); a caller may still force it.
  const search = searchLabel ?? (shown.length > SEARCH_FROM ? copy.search : undefined)
  const noMatches = noMatchesLabel ?? (search ? copy.noMatches : undefined)
  const visible = filterMenuItems(shown, search ? query : '')
  const firstDestructive = visible.findIndex((item) => item.destructive)
  const Glyph = trigger === 'kebab' ? MoreHorizontal : MoreVertical
  const glyph = loading ? <Spinner /> : <Glyph className="size-4" aria-hidden />

  const triggerEvents = { onClick: guard, onKeyDown: guard }
  const kebabVariant = variant ?? 'plain'

  return (
    <DropdownMenu open={open} onOpenChange={handleOpenChange}>
      {trigger === 'button' ? (
        <DropdownMenuTrigger
          render={
            <Button
              variant={variant === 'key-neutral' || variant === 'default' ? variant : 'outline'}
              size={buttonSize}
              {...triggerEvents}
            />
          }
          disabled={disabled}
          className={triggerClassName}
        >
          {label}
          <ChevronDown aria-hidden />
        </DropdownMenuTrigger>
      ) : kebabVariant === 'plain' || kebabVariant === 'bare' ? (
        <DropdownMenuTrigger
          aria-label={label}
          disabled={disabled}
          {...triggerEvents}
          className={cn(
            kebabVariant === 'plain' && [PLAIN, size === 'sm' ? 'size-7' : 'size-8'],
            triggerClassName,
          )}
        >
          {glyph}
        </DropdownMenuTrigger>
      ) : (
        <DropdownMenuTrigger
          render={
            <Button
              variant={kebabVariant}
              size={size === 'sm' ? 'icon-sm' : 'icon'}
              aria-label={label}
              title={label}
              {...triggerEvents}
            />
          }
          disabled={disabled}
          className={triggerClassName}
        >
          {glyph}
        </DropdownMenuTrigger>
      )}
      <DropdownMenuContent
        align={align}
        className={cn('min-w-48', contentClassName)}
        onClick={guard}
      >
        {search && open ? (
          <ActionMenuSearch label={search} value={query} onChange={setQuery} />
        ) : null}
        {visible.length === 0 && noMatches ? (
          <p className="px-2.5 py-2 text-caption font-normal text-muted-foreground">{noMatches}</p>
        ) : null}
        {visible.map((item, i) => {
          const rule = item.separatorBefore || ((i === firstDestructive || item.heading) && i > 0)
          const render = linkFor(item)
          return (
            <Fragment key={item.id ?? `${item.label}:${item.href ?? ''}`}>
              {rule ? <DropdownMenuSeparator /> : null}
              {item.heading ? (
                <div
                  className={cn(
                    'truncate font-medium text-muted-foreground',
                    compact ? 'px-2.5 pt-1.5 pb-0.5 text-period' : 'px-1.5 py-1 text-caption',
                  )}
                >
                  {item.heading}
                </div>
              ) : null}
              <DropdownMenuItem
                variant={item.destructive ? 'destructive' : 'default'}
                disabled={item.disabled}
                className={cn(
                  item.description && 'items-start',
                  compact &&
                    'min-h-8 gap-2 rounded-md px-2.5 py-1 text-caption font-normal focus:bg-muted',
                )}
                onClick={item.onSelect}
                {...(render ? { render } : {})}
              >
                {item.media ? (
                  item.media
                ) : item.icon ? (
                  <item.icon
                    className={cn(
                      'size-4',
                      !item.destructive && 'text-muted-foreground',
                      item.description && 'mt-0.5',
                    )}
                    aria-hidden
                  />
                ) : null}
                {item.description ? (
                  <span className="flex min-w-0 flex-col gap-0.5">
                    {item.label}
                    <span className="max-w-64 text-caption whitespace-normal text-muted-foreground">
                      {item.description}
                    </span>
                  </span>
                ) : compact ? (
                  <TruncatedText text={item.label} tip={item.tip} />
                ) : (
                  item.label
                )}
              </DropdownMenuItem>
            </Fragment>
          )
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
