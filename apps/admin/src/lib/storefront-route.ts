import type { TemplateKind } from '@commerce/core/theme'

/**
 * Store address ↔ Customize template, both ways, for the canvas that is the real store page:
 * a link followed in the canvas (Inspector off) tells the editor which template and which
 * product, collection or page to switch to, and the template being edited tells the canvas which
 * page to open. Mirrors the storefront's `liquidTemplateFor` (`apps/storefront/src/lib/
 * liquid-scope.ts`). Plain logic, no React.
 */

export type StoreRoute = {
  template: TemplateKind
  /** An alternate template (`?view=<suffix>` in a theme preview), or ''. */
  suffix: string
  /** The product, collection, page, blog or post the page shows; null for fixed pages. */
  handle: string | null
  /** An article's blog handle. */
  blog?: string
}

/** Pages with a fixed address. Account pages refuse framing, so they never are the canvas. */
const FIXED: Partial<Record<TemplateKind, string>> = {
  home: '/',
  cart: '/cart',
  search: '/search',
  not_found: '/404',
}

/** A market's prefix (`/ae`, `/en-us`) before the page's own address. */
const MARKET = /^\/[a-z]{2}(?:-[a-z]{2})?(?=\/|$)/i

const decode = (s: string): string | null => {
  try {
    return decodeURIComponent(s)
  } catch {
    return null
  }
}

/** Pages a frame cannot show (they refuse framing) or that are not a template's page. */
const NOT_FRAMED = /^\/(checkout|account|affiliate|policies)(\/|$)/

function routeOf(pathname: string, suffix: string): StoreRoute | null {
  const p = pathname.replace(/\/+$/, '') || '/'
  if (NOT_FRAMED.test(p)) return null
  if (p === '/') return { template: 'home', suffix, handle: null }
  const one = /^\/(products|collections|pages|blogs)\/([^/]+)$/.exec(p)
  if (one?.[1] && one[2]) {
    const handle = decode(one[2])
    if (handle === null) return null
    const kinds = {
      products: 'product',
      collections: 'collection',
      pages: 'page',
      blogs: 'blog',
    } as const
    return { template: kinds[one[1] as keyof typeof kinds], suffix, handle }
  }
  const post = /^\/blogs\/([^/]+)\/([^/]+)$/.exec(p)
  if (post?.[1] && post[2]) {
    const blog = decode(post[1])
    const handle = decode(post[2])
    if (blog === null || handle === null) return null
    return { template: 'article', suffix, handle, blog }
  }
  if (p === '/cart') return { template: 'cart', suffix, handle: null }
  if (p === '/search') return { template: 'search', suffix, handle: null }
  return null
}

/**
 * The template (and resource) a store page address draws, or null for an address that is no
 * template's page (checkout, account, policies, the collections list) — the editor then stays on
 * the template it has. A market prefix is skipped.
 */
export function routeForPath(path: string): StoreRoute | null {
  const [pathname = '/', search = ''] = path.split('?', 2)
  const suffix = new URLSearchParams(search).get('view') ?? ''
  const direct = routeOf(pathname, suffix)
  if (direct) return direct
  const bare = pathname.replace(MARKET, '')
  return bare !== pathname ? routeOf(bare || '/', suffix) : null
}

const PREFIX: Partial<Record<TemplateKind, string>> = {
  product: '/products/',
  collection: '/collections/',
  page: '/pages/',
  blog: '/blogs/',
}

/**
 * The store page the canvas opens for a template: the home page, cart, search, or the chosen
 * product, collection or page; an alternate adds `?view=<suffix>`. Null when the page cannot be
 * the canvas (account pages refuse framing) or its resource is not known yet.
 */
export function pathForRoute(
  template: TemplateKind,
  suffix: string,
  handle: string | null,
  blog?: string | null,
): string | null {
  let path: string | null = FIXED[template] ?? null
  const prefix = PREFIX[template]
  if (prefix) path = handle ? `${prefix}${encodeURIComponent(handle)}` : null
  if (template === 'article')
    path =
      handle && blog ? `/blogs/${encodeURIComponent(blog)}/${encodeURIComponent(handle)}` : null
  if (!path) return null
  return suffix ? `${path}?view=${encodeURIComponent(suffix)}` : path
}

/** True when two page addresses are the same page (trailing slash and param order aside). */
export function samePage(a: string, b: string): boolean {
  const norm = (s: string) => {
    const [p = '/', q = ''] = s.split('?', 2)
    const params = new URLSearchParams(q)
    params.sort()
    const query = params.toString()
    return `${p.replace(/\/+$/, '') || '/'}${query ? `?${query}` : ''}`
  }
  return norm(a) === norm(b)
}
