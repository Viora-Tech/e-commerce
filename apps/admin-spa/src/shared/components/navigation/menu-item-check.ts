import type { MenuItem } from '@/data/menus'
import { normalisePastedUrl } from '@/lib/customize-links'
import { hasLink } from './link-sources'

/** Why an item cannot be kept yet, per field. */
export type ItemErrors = { label?: 'missing'; link?: 'missing' | 'bad' }

/** An item's problems (no label, no link, an address that is not one), or null when it is fine. */
export function checkItem(item: MenuItem): ItemErrors | null {
  const errors: ItemErrors = {}
  if (!item.title.trim()) errors.label = 'missing'
  if (!hasLink(item)) errors.link = 'missing'
  else if (item.type === 'url' && !normalisePastedUrl(item.value ?? '')) errors.link = 'bad'
  return errors.label || errors.link ? errors : null
}

/** Every item in the tree that cannot be saved yet, nested ones included. */
export function invalidItems(items: MenuItem[], out = new Map<string, ItemErrors>()) {
  for (const item of items) {
    const errors = checkItem(item)
    if (errors) out.set(item.id, errors)
    invalidItems(item.children ?? [], out)
  }
  return out
}

/** A typed address in the form the storefront stores (https:// added to a bare domain). */
export function tidyItem(item: MenuItem): MenuItem {
  const children = item.children?.map(tidyItem)
  const title = item.title.trim()
  const next: MenuItem = { ...item, title, ...(children ? { children } : {}) }
  if (item.type === 'url') next.value = normalisePastedUrl(item.value ?? '') ?? item.value ?? ''
  return next
}

/**
 * The items the server link check can read: half-filled items (still open in the editor) are
 * left out with everything under them, so the check never fails on them.
 */
export function checkableItems(items: MenuItem[]): MenuItem[] {
  return items
    .filter((item) => !checkItem(item))
    .map((item) => (item.children ? { ...item, children: checkableItems(item.children) } : item))
}
