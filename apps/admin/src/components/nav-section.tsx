'use client'

import { ChevronRight, ExternalLink, MoreHorizontal, Pin, PinOff } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@commerce/ui/shadcn/dropdown-menu'
import { useSidebar } from '@commerce/ui/shadcn/sidebar'
import { Tooltip, TooltipContent, TooltipTrigger } from '@commerce/ui/shadcn/tooltip'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { useRef, useState } from 'react'
import Link from '@/components/layout/link'
import { layoutContent } from '@/data/layout'
import {
  activeChildHref,
  isSectionActive,
  isSectionLinkActive,
  type NavChild,
  type NavItem,
  navigationContent,
} from '@/data/navigation'
import { useCopy } from '@/hooks/use-copy'
import { base, instant, pill } from '@/lib/motion'
import { SIDEBAR_CONTROL, SIDEBAR_LABEL } from '@/lib/sidebar-motion'
import NavAppLogo from './nav-app-logo'

type NavSectionProps = {
  item: NavItem
  pathname: string
  /** The count pill (Figma "Sidebar menu button" › Count); hidden at 0. */
  count?: number | undefined
  /** Counts by href, for the section's sub-pages. */
  counts?: Record<string, number> | undefined
  /** Pin or Unpin this row (apps and sales channels, `item.pinned` set); no button without it. */
  onTogglePin?: (() => void) | undefined
}

/** A manual open/closed choice only holds for the route it was made on. */
type OpenOverride = { pathname: string; open: boolean }

const FOCUS =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-sidebar'

/* Figma "shadcn/Sidebar menu button": 32px rows, 8px sides, 8px gap, radius 6, a 16px icon in
   the sidebar ink and a muted chevron on the right. The active row is the sidebar-accent fill
   (a shared layout element, so it slides) with a medium-weight label. */
const ROW = `group/row relative isolate flex h-8 w-full min-w-0 items-center gap-2 overflow-hidden rounded-[0.375rem] px-2 text-body text-sidebar-foreground transition-colors hover:bg-sidebar-accent/60 [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-sidebar-foreground ${FOCUS}`
const ROW_ACTIVE = 'font-medium hover:bg-transparent'
const ROW_OPEN = 'font-medium'
/* Figma "Sidebar sub item": 28px rows, 8px sides, radius 6, 14px muted text. */
const CHILD = `relative isolate flex h-7 w-full min-w-0 items-center rounded-[0.375rem] px-2 text-body text-muted-foreground transition-colors hover:bg-sidebar-accent/60 hover:text-sidebar-foreground ${FOCUS}`
/* Figma "Sidebar sub item" active: the accent fill and medium label; the "|" rail beside it
   brightens for that row (owner: the marker sits on the rail, not inside the pill). */
const CHILD_ACTIVE =
  'font-medium text-sidebar-foreground hover:bg-transparent before:absolute before:inset-y-1 before:-left-2.5 before:w-0.5 before:rounded-full before:bg-sidebar-foreground'

/** The count on a row (Figma "Sidebar menu button" › Count). */
function CountPill({ count, title }: { count: number; title: string }) {
  return (
    <span
      title={title}
      className="flex h-4.5 min-w-5 shrink-0 items-center justify-center rounded-full bg-badge-count px-1.5 text-micro leading-3.5 font-semibold text-foreground tabular-nums group-data-[collapsible=icon]:hidden"
    >
      {count > 99 ? '99+' : count}
    </span>
  )
}

/**
 * The children to list when the section caps them (an app's pages, Figma 928:10728): the first
 * `limit`, swapping the last for the page on screen when that one sits past the cap.
 */
function cappedChildren(
  children: NavChild[],
  activeHref: string | null,
  limit: number,
): NavChild[] {
  if (children.length <= limit) return children
  const at = children.findIndex((c) => c.href === activeHref)
  const current = children[at]
  return at >= limit && current
    ? [...children.slice(0, limit - 1), current]
    : children.slice(0, limit)
}

/** A child that leaves the admin (the App Store website) opens in a new tab. */
const EXTERNAL = { target: '_blank', rel: 'noopener noreferrer' } as const

/** One rail entry: the section link, a chevron toggle when it has sub-pages, and the guided child list. */
export default function NavSection({
  item,
  pathname,
  count = 0,
  counts = {},
  onTogglePin,
}: NavSectionProps) {
  // Hooks
  const copy = useCopy(navigationContent)
  const layoutCopy = useCopy(layoutContent)
  const reduced = useReducedMotion()
  const { state: sidebarState, isMobile } = useSidebar()
  const [override, setOverride] = useState<OpenOverride | null>(null)
  const [showAll, setShowAll] = useState(false)
  const listRef = useRef<HTMLUListElement>(null)

  // Derived
  const hint = (n: number) => (item.countKind === 'unread' ? copy.unreadHint(n) : copy.countHint(n))

  // Event handlers
  const handleToggle = () => {
    setOverride({ pathname, open: !open })
  }
  /* "View more" disappears once pressed, so keyboard focus moves to the first page it revealed. */
  const handleShowAll = () => {
    const first = children.find((c) => !listed.includes(c))
    setShowAll(true)
    if (!first) return
    requestAnimationFrame(() => {
      listRef.current
        ?.querySelector<HTMLAnchorElement>(`a[href="${CSS.escape(first.href)}"]`)
        ?.focus()
    })
  }

  // Render logic
  const children = item.children ?? []
  const sectionActive = isSectionActive(pathname, item)
  const linkActive = isSectionLinkActive(pathname, item)
  const activeHref = activeChildHref(pathname, children)
  const open =
    children.length > 0 && (override?.pathname === pathname ? override.open : sectionActive)
  const listed =
    item.childLimit && !showAll ? cappedChildren(children, activeHref, item.childLimit) : children
  const hidden = children.length - listed.length
  const toggleLabel = open ? copy.collapseSection(item.label) : copy.expandSection(item.label)
  const pinnable = onTogglePin !== undefined
  const pinLabel = item.pinned ? copy.unpin(item.label) : copy.pin(item.label)
  const slide = reduced ? instant : pill
  const reveal = reduced ? instant : base
  /* The collapsed rail shows icons only, so each one names itself in a tooltip (Figma rail). */
  const railTip = sidebarState === 'collapsed' && !isMobile
  const link = (
    <Link
      href={item.href}
      prefetch="auto"
      aria-current={linkActive ? 'page' : undefined}
      className={cn(
        ROW,
        linkActive && ROW_ACTIVE,
        open && !linkActive && ROW_OPEN,
        children.length > 0 && 'pr-9',
        pinnable && (children.length > 0 ? 'pr-15' : 'pr-8'),
      )}
    >
      {linkActive ? (
        <motion.span
          layoutId="nav-active-pill"
          transition={slide}
          className="absolute inset-0 -z-10 rounded-[0.375rem] bg-sidebar-accent before:absolute before:inset-y-1.5 before:left-0 before:w-0.75 before:rounded-full before:bg-sidebar-foreground"
          aria-hidden
        />
      ) : sectionActive ? (
        /* Figma "Route=Orders": while one of its sub-pages is open the section row keeps the
             accent fill (the collapsed rail shows only this icon, so it carries it there too). */
        <span className="absolute inset-0 -z-10 rounded-[0.375rem] bg-sidebar-accent" aria-hidden />
      ) : null}
      {item.appId ? (
        <NavAppLogo id={item.appId} fallback={item.icon} className={item.iconClassName} />
      ) : (
        <item.icon className={item.iconClassName} />
      )}
      <span className={cn('min-w-0 flex-1 truncate', SIDEBAR_LABEL)}>{item.label}</span>
      {count > 0 ? <CountPill count={count} title={hint(count)} /> : null}
    </Link>
  )

  return (
    <li className="flex flex-col">
      <div className="group/pin relative">
        {railTip && children.length > 0 ? (
          /* Figma "State · Collapsed flyout": on the icon rail, hovering or clicking a section
             with sub-pages opens a flyout of its pages, so they stay one click away. */
          <DropdownMenu>
            <DropdownMenuTrigger openOnHover delay={80} nativeButton={false} render={link} />
            <DropdownMenuContent side="right" align="start" sideOffset={8} className="min-w-48">
              <DropdownMenuGroup>
                <DropdownMenuLabel className="text-period font-medium text-muted-foreground">
                  {item.label}
                </DropdownMenuLabel>
              </DropdownMenuGroup>
              <DropdownMenuSeparator />
              {children.map((child) => (
                <DropdownMenuItem
                  key={child.href}
                  render={
                    <Link href={child.href} prefetch="auto" {...(child.external ? EXTERNAL : {})} />
                  }
                  className={cn(child.href === activeHref && 'font-medium text-foreground')}
                >
                  {child.label}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : railTip ? (
          <Tooltip>
            <TooltipTrigger render={link} />
            <TooltipContent side="right" sideOffset={8}>
              {item.label}
            </TooltipContent>
          </Tooltip>
        ) : (
          link
        )}
        {pinnable ? (
          <>
            {/* Shopify's sidebar: a row shown only because its page is open carries a small dot;
                hovering the row or tabbing onto it swaps it for the Pin button. */}
            {item.pinned ? null : (
              <span
                aria-hidden="true"
                className={cn(
                  'pointer-events-none absolute top-1/2 flex size-6 -translate-y-1/2 items-center justify-center group-hover/pin:opacity-0 group-has-focus-visible/pin:opacity-0 pointer-coarse:hidden',
                  children.length > 0 ? 'right-7' : 'right-1',
                  SIDEBAR_CONTROL,
                )}
              >
                <span className="size-1.5 rounded-full bg-muted-foreground" />
              </span>
            )}
            <Tooltip>
              <TooltipTrigger
                render={
                  <button
                    type="button"
                    aria-label={pinLabel}
                    onClick={onTogglePin}
                    className={cn(
                      'absolute top-1/2 flex size-6 -translate-y-1/2 items-center justify-center rounded-[0.375rem] text-muted-foreground opacity-0 hover:bg-sidebar-accent hover:text-sidebar-foreground group-hover/pin:opacity-100 group-has-focus-visible/pin:opacity-100 pointer-coarse:opacity-100 [&_svg]:size-3.5',
                      children.length > 0 ? 'right-7' : 'right-1',
                      SIDEBAR_CONTROL,
                      FOCUS,
                    )}
                  />
                }
              >
                {item.pinned ? <PinOff aria-hidden="true" /> : <Pin aria-hidden="true" />}
              </TooltipTrigger>
              <TooltipContent side="top">{pinLabel}</TooltipContent>
            </Tooltip>
          </>
        ) : null}
        {children.length > 0 ? (
          /* Figma "State · Row hover": the chevron names what it does ("Show Products pages"). */
          <Tooltip>
            <TooltipTrigger
              render={
                <button
                  type="button"
                  aria-expanded={open}
                  aria-label={toggleLabel}
                  onClick={handleToggle}
                  className={cn(
                    'absolute top-1/2 right-1 flex size-6 -translate-y-1/2 items-center justify-center rounded-[0.375rem] text-muted-foreground hover:text-sidebar-foreground',
                    SIDEBAR_CONTROL,
                    FOCUS,
                  )}
                />
              }
            >
              <ChevronRight
                className={cn(
                  'size-4 transition-transform duration-200 ease-out motion-reduce:transition-none',
                  open && 'rotate-90',
                )}
              />
            </TooltipTrigger>
            <TooltipContent side="top">{toggleLabel}</TooltipContent>
          </Tooltip>
        ) : null}
      </div>
      <AnimatePresence initial={false}>
        {open ? (
          <motion.ul
            key="children"
            ref={listRef}
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={reveal}
            className="relative mt-1 ml-4 flex flex-col gap-0.5 overflow-hidden pl-2.5 before:absolute before:inset-y-0 before:left-0 before:w-px before:bg-border group-data-[collapsible=icon]:hidden"
          >
            {listed.map((child) => {
              const active = child.href === activeHref
              const childCount = counts[child.href] ?? 0
              return (
                <li key={child.href}>
                  <Link
                    href={child.href}
                    prefetch="auto"
                    {...(child.external ? EXTERNAL : {})}
                    aria-current={active ? 'page' : undefined}
                    className={cn(CHILD, active && CHILD_ACTIVE)}
                  >
                    {active ? (
                      <motion.span
                        layoutId="nav-child-active-pill"
                        transition={slide}
                        className="absolute inset-0 -z-10 rounded-[0.375rem] bg-sidebar-accent"
                        aria-hidden
                      />
                    ) : null}
                    <span className="min-w-0 flex-1 truncate">{child.label}</span>
                    {childCount > 0 ? (
                      <CountPill count={childCount} title={hint(childCount)} />
                    ) : null}
                    {child.external ? (
                      <ExternalLink aria-hidden="true" className="size-3.5 shrink-0" />
                    ) : null}
                  </Link>
                </li>
              )
            })}
            {hidden > 0 ? (
              <li>
                <button type="button" onClick={handleShowAll} className={cn(CHILD, 'gap-2')}>
                  <span className="min-w-0 flex-1 truncate text-left">
                    {layoutCopy.viewMorePages(hidden)}
                  </span>
                  <MoreHorizontal aria-hidden="true" className="size-3.5 shrink-0" />
                </button>
              </li>
            ) : null}
          </motion.ul>
        ) : null}
      </AnimatePresence>
    </li>
  )
}
