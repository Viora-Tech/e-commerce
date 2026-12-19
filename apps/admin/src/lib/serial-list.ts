import { SERIAL_TABS, type SerialTab } from '@commerce/core/serials'
import type { FilterGroup } from '@/components/table/filter-panel'
import type { TableSort } from '@/components/table/resource-table'
import type { serialsContent } from '@/data/serials'
import type { SearchParams } from '@/lib/list-query'
import { parseRowsPerPage } from '@/lib/rows-per-page'

/*
 * Stock › Serial numbers in the URL (tab, search, product, location, sort, page) and how it
 * becomes the API's input. The server filters, sorts and pages; the same reading is used by
 * `page.tsx` for the first page and by the list after any change.
 */

export type SerialListQuery = {
  tab: SerialTab
  query: string
  product: string | null
  location: string | null
  sort: string | null
  page: number
  perPage: number
}

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) || null
/** The longest search the API takes. */
const SEARCH_MAX = 200
const UUID = /^[0-9a-f-]{36}$/i

/** The page's query string on the server, read as the list reads it in the browser. */
export function parseSerialListQuery(sp: SearchParams): SerialListQuery {
  const page = Number.parseInt(first(sp.page) ?? '', 10)
  const tab = first(sp.tab)
  return {
    tab: SERIAL_TABS.find((t) => t === tab) ?? 'all',
    query: first(sp.query) ?? '',
    product: first(sp.product),
    location: first(sp.location),
    sort: first(sp.sort),
    page: page > 0 ? page : 1,
    perPage: parseRowsPerPage(sp.perPage),
  }
}

/** Last added first. */
export const SERIAL_DEFAULT_SORT: TableSort = { id: 'cameIn', desc: true }

/** `?sort=serial.asc` as the table's sort; anything else (or none) is the default. */
export function parseSerialSort(param: string | null): TableSort | null {
  const match = /^(cameIn|serial)\.(asc|desc)$/.exec(param ?? '')
  return match?.[1] ? { id: match[1], desc: match[2] === 'desc' } : null
}

/** The table's sort as `?sort=`; the default sort leaves the URL clean. */
export function serialSortParam(sort: TableSort | null): string | null {
  if (!sort || (sort.id === SERIAL_DEFAULT_SORT.id && sort.desc)) return null
  return `${sort.id}.${sort.desc ? 'desc' : 'asc'}`
}

/** An id typed or cut short in the address is no filter, never a failed page. */
const idOf = (value: string | null) => (value && UUID.test(value) ? value : undefined)

/** The search and filters as the API takes them (the list and the export share them). */
export function serialFilterInput(q: SerialListQuery) {
  const sort = parseSerialSort(q.sort)
  const serial = sort?.desc ? ('serial_desc' as const) : ('serial' as const)
  const added = sort && !sort.desc ? ('oldest' as const) : ('newest' as const)
  return {
    tab: q.tab,
    search: q.query.trim().slice(0, SEARCH_MAX) || undefined,
    productId: idOf(q.product),
    locationId: idOf(q.location),
    sort: sort?.id === 'serial' ? serial : added,
  }
}

export function serialListInput(q: SerialListQuery) {
  return {
    ...serialFilterInput(q),
    page: Math.max(1, q.page),
    perPage: parseRowsPerPage(q.perPage),
  }
}

/** The Filter menu: the location, for a store with more than one. */
export function serialFilterGroups(
  q: { location: string | null },
  copy: typeof serialsContent,
  locations: readonly { id: string; name: string }[],
  onChange: (patch: { location: string | null }) => void,
): FilterGroup[] | undefined {
  if (locations.length < 2) return undefined
  return [
    {
      key: 'location',
      type: 'select',
      label: copy.location,
      options: locations.map((l) => ({ value: l.id, label: l.name })),
      value: q.location,
      onChange: (location) => onChange({ location }),
      anyLabel: copy.anyLocation,
    },
  ]
}
