import { isSectionActive, type NavItem } from '@/data/navigation'

/**
 * Sidebar pinning (owner, 30 Nov 2026, Shopify's sidebar): each app and sales channel row can be
 * pinned. Pinned rows always show; an unpinned row shows only while the page on screen is inside
 * it, marked with a dot. The pins are saved per member on the server (`account.setSidebarPins`).
 * A member who never pinned anything has no list (null): the rows the sidebar showed before
 * pinning existed count as pinned, so nothing disappears until they unpin it. Pure helpers only.
 */

/** A row's pin key: its section path (`/apps/<id>` for an app, `/online-store` for a channel). */
export function pinKey(item: Pick<NavItem, 'href' | 'base'>): string {
  return item.base ?? item.href
}

/** The pins in force: the saved list, or the default rows while nothing was ever saved. */
export function effectivePins(
  pins: readonly string[] | null,
  defaults: readonly string[],
): string[] {
  return [...(pins ?? defaults)]
}

/** One row to draw: pinned, or shown only because the page on screen is inside it. */
export type PinnedRow = { item: NavItem; key: string; pinned: boolean }

/**
 * The rows to show, in the given order: every pinned row, plus an unpinned one while
 * `pathname` is inside it (`pinned: false`, drawn with the dot).
 */
export function visiblePinRows(
  items: readonly NavItem[],
  pins: readonly string[] | null,
  defaults: readonly string[],
  pathname: string,
): PinnedRow[] {
  const pinned = new Set(effectivePins(pins, defaults))
  return items.flatMap((item): PinnedRow[] => {
    const key = pinKey(item)
    if (pinned.has(key)) return [{ item, key, pinned: true }]
    return isSectionActive(pathname, item) ? [{ item, key, pinned: false }] : []
  })
}

/** The pins after pressing Pin or Unpin on `key`; the defaults become the list on the first press. */
export function togglePin(
  pins: readonly string[] | null,
  defaults: readonly string[],
  key: string,
): string[] {
  const list = effectivePins(pins, defaults)
  return list.includes(key) ? list.filter((k) => k !== key) : [...list, key]
}
