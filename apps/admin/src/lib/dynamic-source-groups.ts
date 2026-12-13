import type { SourceOption } from '@commerce/core/dynamic-sources'

/**
 * How "Connect dynamic source" lays out the catalog, Shopify's way: the page's own resource
 * first (a product template's product fields, then its metafields; a collection's likewise),
 * then the store. Content type entries (metaobjects, e.g. the categories an import brings in)
 * are not listed by default: they show when searched for, or when one is the connected source.
 * Pure, so the picker only renders.
 */

/** One pickable source: what gets inserted (`path`) and what the row reads. */
export type SourceRow = { path: string; label: string }

/** A heading and its rows: "Product", "Product metafields", "Store", "Colour · Black". */
export type PickerGroup = { key: string; title: string; rows: SourceRow[] }

export type PickerTitles = {
  product: string
  productMetafields: string
  collection: string
  collectionMetafields: string
  shop: string
}

const has = (text: string, q: string) => text.toLowerCase().includes(q)

const groupKey = (option: SourceOption): string => {
  if (option.group !== 'metaobject') return option.group
  const [, type = '', handle = ''] = option.path.split('.')
  return `metaobject:${type}:${handle}`
}

const groupTitle = (option: SourceOption, titles: PickerTitles): string => {
  switch (option.group) {
    case 'product':
      return titles.product
    case 'product_metafields':
      return titles.productMetafields
    case 'collection':
      return titles.collection
    case 'collection_metafields':
      return titles.collectionMetafields
    case 'shop':
      return titles.shop
    default:
      return [option.definition, option.entry].filter(Boolean).join(' · ')
  }
}

/**
 * The picker's groups in catalog order (resource, its metafields, store, then entries). With a
 * `query` every source is searched, content type entries included: a group whose title matches
 * keeps all its rows, otherwise only matching rows stay. Without one, entries are left out
 * unless one holds the `current` source.
 */
export function pickerGroups(
  options: readonly SourceOption[],
  labelOf: (option: SourceOption) => string,
  titles: PickerTitles,
  query = '',
  current: string | null = null,
): PickerGroup[] {
  const q = query.trim().toLowerCase()
  const currentGroup = options.find((o) => o.path === current)
  const keep = currentGroup ? groupKey(currentGroup) : null
  const groups = new Map<string, PickerGroup>()
  for (const option of options) {
    const key = groupKey(option)
    if (option.group === 'metaobject' && !q && key !== keep) continue
    let group = groups.get(key)
    if (!group) {
      group = { key, title: groupTitle(option, titles), rows: [] }
      groups.set(key, group)
    }
    group.rows.push({ path: option.path, label: labelOf(option) })
  }
  if (!q) return [...groups.values()]
  return [...groups.values()].flatMap((group) => {
    if (has(group.title, q)) return [group]
    const rows = group.rows.filter((r) => has(r.label, q))
    return rows.length ? [{ ...group, rows }] : []
  })
}

/** Whether the store has content type entries that fit but are left out until searched. */
export const hasHiddenEntries = (options: readonly SourceOption[], query: string): boolean =>
  !query.trim() && options.some((o) => o.group === 'metaobject')

/** `text` split around each case-insensitive match of `query`, for highlighting. */
export function splitMatch(text: string, query: string): { text: string; match: boolean }[] {
  const q = query.trim().toLowerCase()
  if (!q) return [{ text, match: false }]
  const parts: { text: string; match: boolean }[] = []
  const lower = text.toLowerCase()
  let from = 0
  for (let at = lower.indexOf(q); at !== -1; at = lower.indexOf(q, from)) {
    if (at > from) parts.push({ text: text.slice(from, at), match: false })
    parts.push({ text: text.slice(at, at + q.length), match: true })
    from = at + q.length
  }
  if (from < text.length) parts.push({ text: text.slice(from), match: false })
  return parts
}
