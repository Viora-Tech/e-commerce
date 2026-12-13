import type { NavigationItem, NavigationItemType } from '@commerce/db'

/** A menu item as it renders, with its nested items. Matches the blocks package's NavLink. */
export type NavLink = {
  /** The menu item's id: stable, unique within the menu, so it keys the rendered list. */
  id: string
  label: string
  href: string
  children?: NavLink[] | undefined
}

/** A footer column: a heading over a list of links. */
export type NavColumn = { id: string; heading: string; links: NavLink[] }

/**
 * Public path prefixes for the types that store a handle (an article stores
 * `blog/article`, a policy its type). An item stores the handle rather than an
 * id, so resolving is string work with no lookup behind it; when a product,
 * collection or page handle changes, `onHandleChange` rewrites the menus.
 */
const PREFIX: Record<
  Extract<NavigationItemType, 'product' | 'collection' | 'page' | 'blog' | 'article' | 'policy'>,
  string
> = {
  product: '/products/',
  collection: '/collections/',
  page: '/pages/',
  blog: '/blogs/',
  article: '/blogs/',
  policy: '/policies/',
}

/** Fixed paths for the types that need no value. */
const FIXED: Partial<Record<NavigationItemType, string>> = {
  home: '/',
  search: '/search',
  collections: '/collections',
}

/**
 * A web address a browser would run as code (`javascript:`, `data:`, `vbscript:`). Browsers drop
 * tabs, newlines and control characters inside a scheme, so `java\tscript:` counts too.
 */
export function isScriptUrl(value: string): boolean {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: browsers ignore these in a scheme
  const bare = value.replace(/[\u0000-\u0020]/g, '').toLowerCase()
  return /^(javascript|data|vbscript):/.test(bare)
}

/**
 * The public path for a type and value, or null when a typed item has no
 * destination. Public paths carry no store prefix, the proxy adds it. The admin
 * menu editor shows the same string as "links to".
 */
export function itemPath(type: NavigationItemType, value: string | undefined): string | null {
  const fixed = FIXED[type]
  if (fixed) return fixed
  const v = value?.trim()
  if (!v) return null
  if (type === 'url') return isScriptUrl(v) ? null : v
  return `${PREFIX[type as keyof typeof PREFIX]}${v}`
}

/** The public path an item points at, or null when it cannot resolve. */
export function itemHref(item: NavigationItem): string | null {
  return itemPath(item.type, item.value)
}

/**
 * The items that resolve, in order and nested, as links the storefront can
 * render. An item that does not resolve is dropped along with its children:
 * validation requires every item to have a destination, so this only happens
 * to data written before that rule.
 */
export function toNavLinks(items: readonly NavigationItem[]): NavLink[] {
  const links: NavLink[] = []
  for (const item of items) {
    const href = itemHref(item)
    if (href === null) continue
    const children = toNavLinks(item.children ?? [])
    const link = { id: item.id, label: item.title, href }
    links.push(children.length > 0 ? { ...link, children } : link)
  }
  return links
}

/**
 * Footer columns for one menu. A flat menu is one column under the menu's
 * title. A nested menu reads like Shopify's footer: each top-level item that
 * has children becomes its own column, and any top-level links without
 * children are gathered into a column under the menu's title.
 */
export function toFooterColumns(
  menu: { id: string; title: string },
  items: readonly NavigationItem[],
): NavColumn[] {
  const links = toNavLinks(items)
  const grouped = links.filter((l) => (l.children?.length ?? 0) > 0)
  if (grouped.length === 0) {
    return links.length > 0 ? [{ id: menu.id, heading: menu.title, links }] : []
  }
  const loose = links.filter((l) => (l.children?.length ?? 0) === 0)
  const columns = grouped.map((l) => ({
    id: l.id,
    heading: l.label,
    links: (l.children ?? []).map(({ id, label, href }) => ({ id, label, href })),
  }))
  return loose.length > 0
    ? [{ id: menu.id, heading: menu.title, links: loose }, ...columns]
    : columns
}

/**
 * A footer "Menu" block (Shopify's footer menu block), saved in the Footer section's `menus`
 * list: which menu, an optional heading over it, and for footers moved over from the old
 * Navigation setting, which part of a nested menu it stands for (`parent`: that item's
 * children; `part: 'loose'`: the top-level links without children), so they look the same.
 */
export type FooterMenuBlock = {
  heading?: unknown
  menu?: unknown
  parent?: unknown
  part?: unknown
  _key?: unknown
}

type MenuLike = { id: string; title: string; handle: string; items: readonly NavigationItem[] }

const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '')

/** The footer's columns from its Menu blocks, in order; a block whose menu is gone draws nothing. */
export function footerMenuColumns(
  blocks: readonly FooterMenuBlock[],
  menusByHandle: ReadonlyMap<string, MenuLike>,
): NavColumn[] {
  return blocks.flatMap((block, index) => {
    const menu = menusByHandle.get(text(block.menu))
    if (!menu) return []
    const links = toNavLinks(menu.items)
    const id = text(block._key) || `${menu.id}-${index}`
    const heading = text(block.heading)
    const parent = links.find((l) => l.id === text(block.parent) && (l.children?.length ?? 0) > 0)
    if (parent) {
      const children = (parent.children ?? []).map(({ id: cid, label, href }) => ({
        id: cid,
        label,
        href,
      }))
      return [{ id, heading: heading || parent.label, links: children }]
    }
    const shown =
      block.part === 'loose' ? links.filter((l) => (l.children?.length ?? 0) === 0) : links
    if (shown.length === 0) return []
    return [
      {
        id,
        heading: heading || menu.title,
        links: shown.map(({ id: lid, label, href }) => ({ id: lid, label, href })),
      },
    ]
  })
}

/**
 * The Menu blocks that draw exactly the columns the old Navigation setting drew (`footer`
 * handles through `toFooterColumns`): one block for a flat menu; for a nested one, a block for
 * its loose links and one per parent item. Empty when no footer menu is set.
 */
export function legacyFooterMenuBlocks(
  handles: readonly string[],
  menusByHandle: ReadonlyMap<string, MenuLike>,
): FooterMenuBlock[] {
  return handles.flatMap((handle) => {
    const menu = menusByHandle.get(handle)
    if (!menu) return []
    const links = toNavLinks(menu.items)
    const grouped = links.filter((l) => (l.children?.length ?? 0) > 0)
    if (grouped.length === 0) return links.length > 0 ? [{ heading: '', menu: handle }] : []
    const loose = links.some((l) => (l.children?.length ?? 0) === 0)
    return [
      ...(loose ? [{ heading: '', menu: handle, part: 'loose' }] : []),
      ...grouped.map((l) => ({ heading: '', menu: handle, parent: l.id })),
    ]
  })
}
