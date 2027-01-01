import StatusChip from '@/components/layout/status-chip'
import type { ResourceColumnSpec } from '@/components/table/resource-table'
import type { MenuListItem, menusContent } from '@/data/menus'
import type { MenuPlacement } from './placements'

/**
 * Columns of the Menus list, as Shopify's: Menu and Menu items (the top-level titles), then our
 * Used in; Status starts hidden (the columns menu shows it). `usedIn` says where the theme and
 * settings place each menu.
 */
export function menuColumns(
  copy: typeof menusContent,
  usedIn: (m: MenuListItem) => MenuPlacement[],
): ResourceColumnSpec<MenuListItem>[] {
  return [
    {
      id: 'title',
      title: copy.columns.title,
      align: 'start',
      sortValue: (m) => m.title,
      hideable: false,
      render: (m) => <span className="truncate font-medium text-ink-strong">{m.title}</span>,
    },
    {
      id: 'items',
      title: copy.columns.items,
      align: 'start',
      sortValue: (m) => m.topItems ?? '',
      render: (m) => (
        <span className="block max-w-[28rem] truncate" title={m.topItems}>
          {m.topItems || copy.itemCount(m.itemCount)}
        </span>
      ),
    },
    {
      id: 'usedIn',
      title: copy.columns.usedIn,
      align: 'start',
      render: (m) => {
        const placements = usedIn(m)
        return placements.length > 0 ? (
          placements.map((p) => copy.usage[p]).join(', ')
        ) : (
          <span className="text-muted-foreground">{copy.notUsed}</span>
        )
      },
    },
    {
      id: 'status',
      title: copy.columns.status,
      render: (m) => (
        <StatusChip tone={usedIn(m).length > 0 ? 'success' : 'neutral'} dot={false}>
          {usedIn(m).length > 0 ? copy.status.active : copy.status.unused}
        </StatusChip>
      ),
    },
  ]
}

/** Columns that start hidden on the Menus list (and its skeleton). */
export const MENU_HIDDEN_COLUMNS = ['status']
