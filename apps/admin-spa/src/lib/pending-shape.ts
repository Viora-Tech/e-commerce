/**
 * Which page shape the first-load placeholder draws for an address (pages/shell-pending.tsx),
 * before the session and shell are read and the page's own code has loaded. The shapes are the
 * ones the pages' own loading screens use, so the screen does not swap one outline for another.
 */
export type PendingShape =
  | { kind: 'dashboard' }
  | { kind: 'list' }
  | { kind: 'detail'; frame: 'order' | 'columns' | 'detail' }
  | { kind: 'section' }

/** Pages that open on a table (their own loading screens are ListPageSkeleton). */
const LIST_PAGES = [
  '/orders',
  '/orders/drafts',
  '/orders/abandoned-checkouts',
  '/orders/shipments',
  '/orders/returns',
  '/products',
  '/products/collections',
  '/products/gift-cards',
  '/products/preorders',
  '/stock/inventory',
  '/stock/serial-numbers',
  '/stock/purchase-orders',
  '/stock/inbound-shipments',
  '/stock/suppliers',
  '/stock/transfers',
  '/customers',
  '/customers/segments',
  '/customers/companies',
  '/content/blog-posts',
  '/content/files',
  '/content/menus',
  '/content/menus/redirects',
  '/discounts',
  '/markets',
  '/markets/catalogs',
  '/markets/rollouts',
  '/online-store/pages',
  '/growth/campaigns',
  '/growth/links',
] as const

/** Lists drawn as tables whose sub-pages are not records of the list (app pages, entry types). */
const OTHER_LISTS = ['/apps', '/content/metaobjects'] as const

/** Records opened from a list that use the order page's frame (Next step card on top). */
const ORDER_FRAME = ['/orders', '/orders/returns'] as const

/** Records opened from a list on a full-width two-column page. */
const COLUMNS_FRAME = ['/orders/drafts'] as const

/** Areas whose pages are forms in a section frame (Settings, Account), never lists. */
const SECTION_AREAS = ['/settings', '/account'] as const

/** `/a/b/` and `/a/b` are the same page. */
function clean(pathname: string): string {
  return pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname
}

function under(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`)
}

/** A record id (has a digit) or a new record's form. */
function isRecordSegment(segment: string): boolean {
  return segment === 'new' || /\d/.test(segment)
}

/** The list a record page was opened from: the longest list path `pathname` sits below. */
function parentList(pathname: string): string | null {
  const hits = LIST_PAGES.filter((p) => pathname.startsWith(`${p}/`))
  return hits.sort((a, b) => b.length - a.length)[0] ?? null
}

/** The placeholder's shape for `pathname`: dashboard, list, record (detail) or plain section. */
export function pendingShape(rawPathname: string): PendingShape {
  const pathname = clean(rawPathname)
  if (pathname === '/') return { kind: 'dashboard' }
  if (SECTION_AREAS.some((area) => under(pathname, area))) return { kind: 'section' }
  const lists: readonly string[] = [...LIST_PAGES, ...OTHER_LISTS]
  if (lists.includes(pathname)) return { kind: 'list' }
  const list = parentList(pathname)
  if (!list) return { kind: 'section' }
  // Only a record's own address counts (`/orders/1042`, `/products/new`): words under a list
  // (`/orders/shipments/pickups`, `/customers/bulk-edit`) are other pages, drawn plain.
  const [first = '', ...rest] = pathname.slice(list.length + 1).split('/')
  if (!isRecordSegment(first)) return { kind: 'section' }
  // Deeper pages (`/products/123/variants/4`) are that record's forms, on the plain detail frame.
  const oneLevel = rest.length === 0
  const frame = !oneLevel
    ? 'detail'
    : (ORDER_FRAME as readonly string[]).includes(list)
      ? 'order'
      : (COLUMNS_FRAME as readonly string[]).includes(list)
        ? 'columns'
        : 'detail'
  return { kind: 'detail', frame }
}
