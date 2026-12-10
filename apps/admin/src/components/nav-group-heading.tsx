'use client'

import { ChevronRight } from '@commerce/ui/icons'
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
import Link from '@/components/layout/link'
import type { NavItem } from '@/data/navigation'
import { SIDEBAR_LABEL } from '@/lib/sidebar-motion'
import NavAppLogo from './nav-app-logo'

type NavGroupHeadingProps = {
  /** The group's name ("Apps", "Sales channels"). */
  label: string
  /** Where the heading goes: the full list (Installed apps). */
  href?: string | undefined
  /** Or a menu of every row, pinned or not (Sales channels has no list page). */
  menu?: { title: string; items: NavItem[] } | undefined
  /** Lights the heading while its list is the page on screen. */
  pathname: string
}

const FOCUS =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-sidebar'

/* Shopify's sidebar sections: a small grey name and a "›", with room above so each group stands
   apart (owner, 30 Nov 2026). It names the group to screen readers through the nav's label too. */
const HEADING = `inline-flex h-6 max-w-full items-center gap-0.5 rounded-[0.375rem] px-2 text-period font-medium text-muted-foreground transition-colors hover:bg-sidebar-accent/60 hover:text-sidebar-foreground aria-[current=page]:text-sidebar-foreground aria-expanded:bg-sidebar-accent/60 [&_svg]:size-3.5 [&_svg]:shrink-0 ${FOCUS}`

/** A group heading that opens the group's full list, so unpinned rows stay one click away. */
export default function NavGroupHeading({ label, href, menu, pathname }: NavGroupHeadingProps) {
  // Render logic
  const text = (
    <>
      <span className="truncate">{label}</span>
      <ChevronRight aria-hidden="true" />
    </>
  )

  return (
    <div
      className={cn(
        'flex pt-4 pb-0.5 group-data-[collapsible=icon]:-mb-6',
        SIDEBAR_LABEL,
        'transition-[opacity,margin]',
      )}
    >
      {menu ? (
        <DropdownMenu>
          <DropdownMenuTrigger className={HEADING}>{text}</DropdownMenuTrigger>
          <DropdownMenuContent side="right" align="start" sideOffset={8} className="min-w-52">
            <DropdownMenuGroup>
              <DropdownMenuLabel>{menu.title}</DropdownMenuLabel>
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            {menu.items.map((item) => (
              <DropdownMenuItem
                key={item.base ?? item.href}
                render={<Link href={item.href} prefetch="auto" />}
              >
                {item.appId ? (
                  <NavAppLogo id={item.appId} fallback={item.icon} />
                ) : (
                  <item.icon className="size-4" />
                )}
                <span className="min-w-0 flex-1 truncate">{item.label}</span>
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : href ? (
        <Link
          href={href}
          prefetch="auto"
          aria-current={pathname === href ? 'page' : undefined}
          className={HEADING}
        >
          {text}
        </Link>
      ) : (
        <span className={HEADING}>{text}</span>
      )}
    </div>
  )
}
