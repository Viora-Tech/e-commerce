import { cn } from '@commerce/ui/lib/utils'
import { Skeleton } from '@commerce/ui/shadcn/skeleton'
import {
  APPS_GROUP,
  activeChildHref,
  isSectionActive,
  isSectionLinkActive,
  NAV_GROUPS,
  type NavItem,
  SETTINGS_GROUP,
  SETTINGS_NAV,
} from '@/data/navigation'
import { useLocale } from '@/hooks/use-copy'
import { localizeNavItems, navGroupName } from '@/lib/page-names'

/* The loaded rail's measurements (components/nav-section.tsx, nav-group-block.tsx): 2rem rows,
   0.5rem sides and gap, a 1rem icon; 1.75rem sub-page rows in the muted ink. */
const ROW =
  'relative flex h-8 min-w-0 items-center gap-2 rounded-[0.375rem] px-2 text-body text-sidebar-foreground [&_svg]:size-4 [&_svg]:shrink-0'
const CHILD =
  'relative flex h-7 min-w-0 items-center rounded-[0.375rem] px-2 text-body text-muted-foreground'
const CHILD_ACTIVE =
  'bg-sidebar-accent font-medium text-sidebar-foreground before:absolute before:inset-y-1 before:-left-2.5 before:w-0.5 before:rounded-full before:bg-sidebar-foreground'
/* The open page's row: the accent fill, with the short bar on its left when the row is the page. */
const ROW_MARK =
  'before:absolute before:inset-y-1.5 before:left-0 before:w-0.75 before:rounded-full before:bg-sidebar-foreground'
const GROUP_LABEL = 'px-2 pt-3.5 pb-1.5 text-period font-medium text-muted-foreground'

/** One rail entry as it will look once loaded, without its count pill or any button. */
function PendingRow({ item, pathname }: { item: NavItem; pathname: string }) {
  // Render logic
  const Icon = item.icon
  const open = isSectionActive(pathname, item)
  const children = open ? (item.children ?? []) : []
  const activeChild = activeChildHref(pathname, children)
  return (
    <li className="flex flex-col">
      <span
        className={cn(
          ROW,
          open && 'bg-sidebar-accent font-medium',
          isSectionLinkActive(pathname, item) && ROW_MARK,
        )}
      >
        <Icon aria-hidden className={item.iconClassName} />
        <span className="truncate">{item.label}</span>
      </span>
      {children.length > 0 ? (
        <ul className="relative mt-0.5 ml-4 flex flex-col gap-0.5 pl-2.5 before:absolute before:inset-y-0 before:left-0 before:w-px before:bg-border">
          {children.map((child) => (
            <li key={child.href} className={cn(CHILD, child.href === activeChild && CHILD_ACTIVE)}>
              <span className="truncate">{child.label}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  )
}

/**
 * The sidebar while the shell is read on the first load: the real menu from the static nav
 * config (`data/navigation.ts`), in the member's language, with the open page's section lit.
 * Only what needs the shell's data is a quiet shape: the store's name and tile, its domain, the
 * installed apps and the member's row. No counts, pins or permission filtering yet (the loaded
 * rail also shows every row while permissions load). Hidden on phones, as the loaded rail is.
 */
export default function ShellPendingSidebar({ pathname }: { pathname: string }) {
  // Hooks
  const locale = useLocale()

  // Render logic
  const groups = [
    ...NAV_GROUPS.map((g) => ({
      label: g.label,
      // Installed apps come with the shell's data; the heading stays so the rail keeps its place.
      items: g.label === APPS_GROUP ? [] : g.items,
    })),
    { label: SETTINGS_GROUP, items: [SETTINGS_NAV] },
  ]
  return (
    <div
      aria-hidden="true"
      className="hidden w-(--sidebar-width) shrink-0 flex-col md:flex [--sidebar-width:16rem]"
    >
      <div className="flex flex-col gap-0.5 px-2.5 pt-3">
        <div className="flex h-12 items-center gap-2.5 px-1.5">
          <Skeleton className="size-8 shrink-0 rounded-sm" />
          <div className="flex min-w-0 flex-1 flex-col gap-1.5">
            <Skeleton className="h-3.5 w-28" />
            <Skeleton className="h-2.5 w-14" />
          </div>
        </div>
        <Skeleton className="h-8 w-full rounded-sm" />
      </div>
      <div className="no-scrollbar flex min-h-0 flex-1 flex-col gap-0.5 overflow-hidden pt-0.5">
        {groups.map((group) => (
          <div key={group.label ?? 'main'} className="flex flex-col gap-0.5 px-2.5">
            {group.label ? (
              <p className={GROUP_LABEL}>{navGroupName(group.label, locale)}</p>
            ) : null}
            <ul className="flex flex-col gap-1">
              {localizeNavItems(group.items, locale).map((item) => (
                <PendingRow key={item.href} item={item} pathname={pathname} />
              ))}
            </ul>
          </div>
        ))}
      </div>
      <div className="flex h-15 items-center gap-2.5 px-4 pb-1">
        <Skeleton className="size-8 shrink-0 rounded-full" />
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <Skeleton className="h-3.5 w-24" />
          <Skeleton className="h-2.5 w-36" />
        </div>
      </div>
    </div>
  )
}
