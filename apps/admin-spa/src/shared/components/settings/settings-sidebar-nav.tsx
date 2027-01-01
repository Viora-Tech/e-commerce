'use client'

import { permissions } from '@commerce/core/permissions'
import { cn } from '@commerce/ui/lib/utils'
import { useSidebar } from '@commerce/ui/shadcn/sidebar'
import { Tooltip, TooltipContent, TooltipTrigger } from '@commerce/ui/shadcn/tooltip'
import { motion, useReducedMotion } from 'motion/react'
import { useEffect, useState } from 'react'
import Link from '@/components/layout/link'
import {
  SETTINGS_GROUPS,
  SETTINGS_HOME,
  type SettingsSection,
  settingsContent,
} from '@/data/settings'
import { useCopy, useLocale } from '@/hooks/use-copy'
import { usePermissions } from '@/hooks/use-permissions'
import { api } from '@/lib/api-client'
import type { Locale } from '@/lib/i18n'
import { instant, pill } from '@/lib/motion'
import { usePathname } from '@/lib/navigation'
import { pageName } from '@/lib/page-names'
import { routes } from '@/lib/routes'
import { SIDEBAR_CONTROL, SIDEBAR_DURATION, SIDEBAR_LABEL } from '@/lib/sidebar-motion'

type SettingsRowProps = {
  section: SettingsSection
  pathname: string
  locale: Locale
  slide: typeof pill
  /** Icons only on the collapsed rail: each row names itself in a tooltip. */
  railTip: boolean
  count?: number
}

const FOCUS =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-sidebar'

/* The same 32px rows as the main rail (nav-section.tsx), so entering Settings only swaps the
   list, not the look. */
const ROW = `relative isolate flex h-8 w-full min-w-0 items-center gap-2 overflow-hidden rounded-[0.375rem] px-2 text-body text-sidebar-foreground transition-colors hover:bg-sidebar-accent/60 [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-sidebar-foreground ${FOCUS}`
const ROW_ACTIVE = 'font-medium hover:bg-transparent'
/* A sub-page row (Staff › Roles): indented under its parent's label, no icon. */
const CHILD = `flex h-8 w-full min-w-0 items-center rounded-[0.375rem] pr-2 pl-8 text-body text-sidebar-foreground transition-colors hover:bg-sidebar-accent/60 group-data-[collapsible=icon]:hidden ${FOCUS}`

const BLOCK = `flex flex-col gap-0.5 px-2.5 transition-[padding] group-data-[collapsible=icon]:px-2 ${SIDEBAR_DURATION}`

const under = (pathname: string, href: string) =>
  pathname === href || pathname.startsWith(`${href}/`)

/** Is `href` the settings page on screen? A deeper page owns its own address (audit #116). */
function isActive(pathname: string, href: string): boolean {
  if (href === SETTINGS_HOME.href) return pathname === href
  if (!under(pathname, href)) return false
  return !SETTINGS_GROUPS.some((g) =>
    g.sections.some(
      (s) =>
        s.href.length > href.length && s.href.startsWith(`${href}/`) && under(pathname, s.href),
    ),
  )
}

/**
 * The settings menu that takes the main sidebar's place while Settings is open (owner, 1 Dec
 * 2026: Shopify's settings mode). Overview and the six groups, each row shown only to members
 * who may open it; the active page sits on a sliding pill and an open page's sub-pages (Staff ›
 * Roles) list under it. On the collapsed rail the icons stay, each named in a tooltip.
 */
export default function SettingsSidebarNav() {
  // Hooks
  const pathname = usePathname()
  const copy = useCopy(settingsContent)
  const locale = useLocale()
  const reduced = useReducedMotion()
  const { state, isMobile } = useSidebar()
  const { loading, hasPermission } = usePermissions()
  const [approvals, setApprovals] = useState(0)

  // Approvals waiting for this member, plus outcomes of their own requests they have not seen.
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-read when the page changes
  useEffect(() => {
    api.approvals
      .counts()
      .then((c) => setApprovals(c.waiting + c.outcomes))
      .catch(() => setApprovals(0))
  }, [pathname])

  // Helpers
  // Hiding is a convenience: every page and procedure checks on the server too.
  const visible = (section: SettingsSection) =>
    loading || hasPermission(section.permission ?? permissions.SETTINGS_READ)

  // Render logic
  const slide = reduced ? instant : pill
  const railTip = state === 'collapsed' && !isMobile

  return (
    <nav aria-label={copy.nav.label} className="flex flex-col gap-0.5">
      {/* More room under the settings search (owner, 1 Dec 2026). */}
      <div className={cn(BLOCK, 'pt-4')}>
        <ul className="flex flex-col gap-1">
          <SettingsRow
            section={SETTINGS_HOME}
            pathname={pathname}
            locale={locale}
            slide={slide}
            railTip={railTip}
          />
        </ul>
      </div>
      {SETTINGS_GROUPS.map((group) => {
        const sections = group.sections.filter(visible)
        if (sections.length === 0) return null
        return (
          <div key={group.id} className={BLOCK}>
            <p
              id={`settings-rail-${group.id}`}
              className={cn(
                'px-2 pt-3.5 pb-1.5 text-period font-medium text-muted-foreground group-data-[collapsible=icon]:-mb-5',
                SIDEBAR_LABEL,
                'transition-[opacity,margin]',
              )}
            >
              {copy.groups[group.id]}
            </p>
            <ul aria-labelledby={`settings-rail-${group.id}`} className="flex flex-col gap-1">
              {sections.map((section) => (
                <SettingsRow
                  key={section.href}
                  section={section}
                  pathname={pathname}
                  locale={locale}
                  slide={slide}
                  railTip={railTip}
                  count={section.href === routes.settings.approvals() ? approvals : 0}
                />
              ))}
            </ul>
          </div>
        )
      })}
    </nav>
  )
}

function SettingsRow({ section, pathname, locale, slide, railTip, count = 0 }: SettingsRowProps) {
  // Render logic
  const name = pageName(section.href, section.title, locale)
  const open = section.href !== SETTINGS_HOME.href && under(pathname, section.href)
  const children = open ? (section.children ?? []) : []
  const activeChild = children.find((c) => under(pathname, c.href))
  const active = isActive(pathname, section.href) && !activeChild
  const link = (
    <Link
      href={section.href}
      prefetch="auto"
      aria-current={active ? 'page' : undefined}
      aria-label={name}
      className={cn(ROW, (active || activeChild) && ROW_ACTIVE)}
    >
      {active ? (
        <motion.span
          layoutId="settings-rail-pill"
          transition={slide}
          className="absolute inset-0 -z-10 rounded-[0.375rem] bg-sidebar-accent"
          aria-hidden
        />
      ) : null}
      <section.icon aria-hidden="true" />
      <span className={cn('min-w-0 flex-1 truncate', SIDEBAR_LABEL)}>{name}</span>
      {count > 0 ? (
        <span
          className={cn(
            'rounded-full bg-primary px-1.5 text-caption text-primary-foreground tabular-nums',
            SIDEBAR_CONTROL,
          )}
        >
          {count}
        </span>
      ) : null}
    </Link>
  )

  return (
    <li className="flex flex-col gap-1">
      {railTip ? (
        <Tooltip>
          <TooltipTrigger render={link} />
          <TooltipContent side="right" sideOffset={8}>
            {name}
          </TooltipContent>
        </Tooltip>
      ) : (
        link
      )}
      {children.length > 0 ? (
        <ul className="flex flex-col gap-1">
          {children.map((child) => {
            const current = child === activeChild
            const label = pageName(child.href, child.title, locale)
            return (
              <li key={child.href}>
                <Link
                  href={child.href}
                  prefetch="auto"
                  aria-current={current ? 'page' : undefined}
                  className={cn(CHILD, current && 'bg-sidebar-accent font-medium')}
                >
                  <span className={cn('min-w-0 flex-1 truncate', SIDEBAR_LABEL)}>{label}</span>
                </Link>
              </li>
            )
          })}
        </ul>
      ) : null}
    </li>
  )
}
