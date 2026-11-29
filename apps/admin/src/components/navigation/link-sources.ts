import { POLICY_TITLES, POLICY_TYPES } from '@commerce/core/policies'
import {
  FileText,
  FolderOpen,
  Home,
  LinkIcon,
  Newspaper,
  Package,
  Search,
  ShieldCheck,
} from '@commerce/ui/icons'
import { destinationPath, type MenuItem, type NavigationItemType } from '@/data/menus'
import { api } from '@/lib/api-client'
import { normalisePastedUrl } from '@/lib/customize-links'

/** The link picker's root rows, in Shopify's order: two direct links, then six to drill into. */
export const LINK_CATEGORIES = [
  'home',
  'search',
  'collections',
  'products',
  'pages',
  'blogs',
  'articles',
  'policies',
] as const
export type LinkCategory = (typeof LINK_CATEGORIES)[number]
export type DrillCategory = Exclude<LinkCategory, 'home' | 'search'>

/** One result inside a category: what the menu item stores, and what the picker shows. */
export type LinkOption = {
  type: NavigationItemType
  value?: string
  title: string
  imageUrl?: string | null
}

export const CATEGORY_ICON: Record<LinkCategory, typeof Home> = {
  home: Home,
  search: Search,
  collections: FolderOpen,
  products: Package,
  pages: FileText,
  blogs: Newspaper,
  articles: Newspaper,
  policies: ShieldCheck,
}

export const TYPE_ICON: Record<NavigationItemType, typeof Home> = {
  home: Home,
  product: Package,
  collection: FolderOpen,
  page: FileText,
  blog: Newspaper,
  article: Newspaper,
  policy: ShieldCheck,
  search: Search,
  collections: FolderOpen,
  url: LinkIcon,
}

export const isDrill = (c: LinkCategory): c is DrillCategory => c !== 'home' && c !== 'search'

/** The item type each drill category picks. */
const CATEGORY_TYPE: Record<DrillCategory, NavigationItemType> = {
  collections: 'collection',
  products: 'product',
  pages: 'page',
  blogs: 'blog',
  articles: 'article',
  policies: 'policy',
}

/** Each category loads once per page visit; products search on the server, the rest filter here. */
const cache = new Map<string, Promise<LinkOption[]>>()

async function fetchCategory(category: DrillCategory, query: string): Promise<LinkOption[]> {
  const type = CATEGORY_TYPE[category]
  if (category === 'products') {
    const { items } = await api.products.list({
      page: 1,
      perPage: 50,
      status: 'active',
      ...(query ? { search: query } : {}),
    })
    return items.map((p) => ({ type, value: p.handle, title: p.title, imageUrl: p.imageUrl }))
  }
  if (category === 'collections') {
    const rows = await api.collections.list()
    return rows
      .filter((c) => c.status === 'active')
      .map((c) => ({ type, value: c.handle, title: c.title, imageUrl: c.imageUrl }))
  }
  if (category === 'blogs') {
    const rows = await api.blog.blogs()
    return rows.map((b) => ({ type, value: b.handle, title: b.title }))
  }
  if (category === 'articles') {
    const { rows } = await api.blog.list({ page: 1, perPage: 100, status: 'published' })
    return rows.map((a) => ({ type, value: `${a.blogHandle}/${a.handle}`, title: a.title }))
  }
  // Pages and policies are both pages; a policy is one with a fixed handle.
  const pages = await api.pages.list()
  const live = pages.filter((p) => p.publishedAt)
  if (category === 'pages') {
    return live.map((p) => ({ type, value: p.handle, title: p.title }))
  }
  const handles = new Set(live.map((p) => p.handle))
  return POLICY_TYPES.filter((t) => handles.has(t)).map((t) => ({
    type,
    value: t,
    title: live.find((p) => p.handle === t)?.title ?? POLICY_TITLES[t],
  }))
}

/** The results for one category, filtered by the search text. */
export async function loadCategory(category: DrillCategory, query: string): Promise<LinkOption[]> {
  const q = query.trim().toLowerCase()
  const key = category === 'products' ? `products:${q}` : category
  let pending = cache.get(key)
  if (!pending) {
    pending = fetchCategory(category, q)
    cache.set(key, pending)
    // A failed load is tried again next time instead of staying broken.
    pending.catch(() => cache.delete(key))
  }
  const rows = await pending
  if (!q || category === 'products') return rows
  return rows.filter((r) => r.title.toLowerCase().includes(q))
}

/** Typed text that reads as an address rather than a search: a path or a domain. */
export function pastedUrl(text: string): string | null {
  const value = text.trim()
  if (!value || /\s/.test(value)) return null
  if (!value.startsWith('/') && !value.includes('.') && !/^[a-z]+:/i.test(value)) return null
  return normalisePastedUrl(value)
}

/** What the Link field shows for a chosen link: a remembered title, else the store path. */
export function linkText(
  item: Pick<MenuItem, 'type' | 'value'>,
  rootLabels: Record<LinkCategory, string>,
  allCollections: string,
): string {
  if (item.type === 'home') return rootLabels.home
  if (item.type === 'search') return rootLabels.search
  if (item.type === 'collections') return allCollections
  if (item.type === 'url') return item.value ?? ''
  return destinationPath(item.type, item.value)
}

/** True when the item has somewhere to go (a typed URL is checked separately on Done). */
export function hasLink(item: Pick<MenuItem, 'type' | 'value'>): boolean {
  if (item.type === 'home' || item.type === 'search' || item.type === 'collections') return true
  return Boolean(item.value?.trim())
}
