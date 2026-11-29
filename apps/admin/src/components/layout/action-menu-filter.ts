import type { ActionItem } from './action-menu'

/**
 * The menu's items whose label holds `query` (any case). A group's heading moves to its first
 * item left, and a group with no matches drops out with its heading and rule. An empty query
 * keeps every item as it is.
 */
export function filterMenuItems(
  items: readonly ActionItem[],
  query: string,
): readonly ActionItem[] {
  const q = query.trim().toLowerCase()
  if (!q) return items
  const shown: ActionItem[] = []
  let heading: string | undefined
  let headed = false
  let rule = false
  for (const item of items) {
    // A heading, a rule or a red item starts a new group.
    if (item.heading || item.separatorBefore || item.destructive) {
      heading = item.heading
      headed = false
      rule = true
    }
    if (!item.label.toLowerCase().includes(q)) continue
    shown.push({
      ...item,
      heading: headed ? undefined : heading,
      separatorBefore: rule && shown.length > 0 && !heading ? true : undefined,
    })
    headed = true
    rule = false
  }
  return shown
}
