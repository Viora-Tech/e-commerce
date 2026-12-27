import 'server-only'
import { blogSitemapEntries, notSystemTest } from '@commerce/core'
import { policyPath, policyTypeOfHandle } from '@commerce/core/policies'
import { normaliseRedirectPath } from '@commerce/core/redirects'
import type { StoreTx } from '@commerce/db'
import {
  collection,
  collectionProduct,
  media,
  page,
  product,
  productMedia,
  urlRedirect,
  variant,
} from '@commerce/db'
import { formatMoney } from '@commerce/money'
import { and, asc, eq, exists, isNotNull, isNull, min } from 'drizzle-orm'
import {
  AI_CRAWLERS,
  LLMS_PRODUCT_LIMIT,
  ROBOTS_ALLOW,
  ROBOTS_DISALLOW,
  SHADOWED_PAGE_HANDLES,
  type SitemapPart,
  seoContent,
} from '@/data/seo'

/** One indexable URL on the store's host. */
type IndexEntry = { path: string; title?: string; updatedAt?: Date | null }

export type StoreIndex = {
  products: (IndexEntry & { title: string; fromPaise: number | null; images?: string[] })[]
  collections: (IndexEntry & { title: string })[]
  pages: (IndexEntry & { title: string })[]
  blog: IndexEntry[]
}

/**
 * Where a published page is really served: the five store policies answer at `/policies/<type>`
 * (`/pages/<handle>` redirects there), and a page whose handle a fixed route owns
 * (`/pages/wishlist`) is never reached, so it has no URL of its own.
 */
export function pageIndexPath(handle: string): string | null {
  const policy = policyTypeOfHandle(handle)
  if (policy) return policyPath(policy)
  return SHADOWED_PAGE_HANDLES.includes(handle) ? null : `/pages/${handle}`
}

/**
 * Leaves out every entry a URL redirect sends elsewhere: the redirect wins over the product or
 * page (`lib/redirects.ts`), so the listed URL would answer 301 and Search Console files it
 * under "Page with redirect". `redirected` holds normalised redirect paths.
 */
export function withoutRedirected(index: StoreIndex, redirected: ReadonlySet<string>): StoreIndex {
  if (!redirected.size) return index
  const keep = <T extends IndexEntry>(list: T[]) =>
    list.filter((e) => !redirected.has(normaliseRedirectPath(e.path)))
  return {
    products: keep(index.products),
    collections: keep(index.collections),
    pages: keep(index.pages),
    blog: keep(index.blog),
  }
}

/**
 * Everything a shopper can reach and a crawler may index: active and published only, each at
 * the URL that answers 200 itself. Empty collections are left out (Google files a page that
 * only says "nothing here yet" as a soft 404; the page itself is `noindex`).
 */
export async function loadStoreIndex(tx: StoreTx): Promise<StoreIndex> {
  const [products, collections, pages, blog, redirects, pictures] = await Promise.all([
    tx
      .select({
        id: product.id,
        handle: product.handle,
        title: product.title,
        updatedAt: product.updatedAt,
        fromPaise: min(variant.pricePaise),
      })
      .from(product)
      .leftJoin(
        variant,
        and(
          eq(variant.productId, product.id),
          isNull(variant.archivedAt),
          eq(variant.hiddenOnStore, false),
        ),
      )
      // The payments wizard's ₹1 test product is never listed.
      .where(and(eq(product.status, 'active'), notSystemTest))
      .groupBy(product.id)
      .orderBy(asc(product.title)),
    tx
      .select({
        handle: collection.handle,
        title: collection.title,
        updatedAt: collection.updatedAt,
      })
      .from(collection)
      .where(
        and(
          eq(collection.status, 'active'),
          exists(
            tx
              .select({ one: collectionProduct.id })
              .from(collectionProduct)
              .innerJoin(product, eq(product.id, collectionProduct.productId))
              .where(
                and(
                  eq(collectionProduct.collectionId, collection.id),
                  eq(product.status, 'active'),
                ),
              ),
          ),
        ),
      )
      .orderBy(asc(collection.title)),
    tx
      .select({ handle: page.handle, title: page.title, updatedAt: page.updatedAt })
      .from(page)
      .where(isNotNull(page.publishedAt))
      .orderBy(asc(page.title)),
    blogSitemapEntries(tx),
    tx.select({ path: urlRedirect.path }).from(urlRedirect),
    // Product pictures for the image sitemap, in gallery order (videos left out below).
    tx
      .select({
        productId: productMedia.productId,
        url: media.url,
        contentType: media.contentType,
      })
      .from(productMedia)
      .innerJoin(media, eq(media.id, productMedia.mediaId))
      .innerJoin(product, eq(product.id, productMedia.productId))
      .where(eq(product.status, 'active'))
      .orderBy(asc(productMedia.productId), asc(productMedia.position), asc(productMedia.id)),
  ])
  const imagesOf = new Map<string, string[]>()
  for (const pic of pictures) {
    if (pic.contentType?.startsWith('video/')) continue
    const list = imagesOf.get(pic.productId) ?? []
    if (list.length < SITEMAP_IMAGES) list.push(pic.url)
    imagesOf.set(pic.productId, list)
  }
  const index: StoreIndex = {
    products: products.map((p) => ({
      path: `/products/${p.handle}`,
      title: p.title,
      updatedAt: p.updatedAt,
      fromPaise: p.fromPaise,
      images: imagesOf.get(p.id) ?? [],
    })),
    collections: collections.map((c) => ({
      path: `/collections/${c.handle}`,
      title: c.title,
      updatedAt: c.updatedAt,
    })),
    pages: pages.flatMap((p) => {
      const path = pageIndexPath(p.handle)
      return path ? [{ path, title: p.title, updatedAt: p.updatedAt }] : []
    }),
    blog,
  }
  return withoutRedirected(index, new Set(redirects.map((r) => r.path)))
}

const XML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&apos;',
}

function xml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => XML_ESCAPES[c] ?? c)
}

/** At most this many pictures per product in the image sitemap (Google reads up to 1,000). */
const SITEMAP_IMAGES = 10

/** A picture's address as an absolute URL on `origin` (media URLs are absolute or rooted). */
function absoluteUrl(url: string, origin: string): string {
  if (/^https?:\/\//i.test(url)) return url
  if (url.startsWith('//')) return `https:${url}`
  return url.startsWith('/') ? `${origin}${url}` : `${origin}/${url}`
}

/** The entries of one part of the sitemap (Shopify's child sitemaps), or of all of it. */
function sitemapEntries(index: StoreIndex, part?: SitemapPart): IndexEntry[] {
  if (part === 'products') return index.products
  if (part === 'collections') return [{ path: '/collections' }, ...index.collections]
  if (part === 'pages') return index.pages
  if (part === 'blogs') return index.blog
  return [
    { path: '/' },
    { path: '/collections' },
    ...index.collections,
    ...index.products,
    ...index.pages,
    ...index.blog,
  ]
}

/**
 * sitemaps.org urlset, with Google's image extension: each product URL lists its pictures
 * (`<image:loc>` only; Google dropped the other image tags in 2022). Handles are URL-safe
 * already; the whole URL is still escaped.
 */
export function sitemapXml(origin: string, index: StoreIndex, part?: SitemapPart): string {
  const entries: (IndexEntry & { images?: string[] })[] = sitemapEntries(index, part)
  const urls = entries.map((e) => {
    const lastmod = e.updatedAt ? `<lastmod>${e.updatedAt.toISOString()}</lastmod>` : ''
    const images = (e.images ?? [])
      .map(
        (u) => `<image:image><image:loc>${xml(absoluteUrl(u, origin))}</image:loc></image:image>`,
      )
      .join('')
    return `<url><loc>${xml(`${origin}${e.path}`)}</loc>${lastmod}${images}</url>`
  })
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">',
    ...urls,
    '</urlset>',
  ].join('\n')
}

/** An empty urlset: what a locked store's sitemap says. */
export function emptySitemapXml(): string {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    '</urlset>',
  ].join('\n')
}

/** Which crawlers robots.txt welcomes (`storefrontLock`). */
type CrawlerAccess = { search: boolean; ai: boolean }

/**
 * robots.txt. Every crawler, search and AI alike, may read the catalogue; carts,
 * checkout, accounts, on-site search and sort permutations stay out. A locked store
 * (password page on) or one with search indexing off asks everyone to stay away
 * entirely; with AI crawlers off, the known AI crawlers get their own `Disallow: /`
 * group (a crawler obeys only the most specific group naming it).
 */
export function robotsTxt(origin: string, access: CrawlerAccess): string {
  if (!access.search) return ['User-agent: *', 'Disallow: /', ''].join('\n')
  const ai = access.ai ? [] : [...AI_CRAWLERS.map((bot) => `User-agent: ${bot}`), 'Disallow: /', '']
  return [
    ...ai,
    'User-agent: *',
    'Allow: /',
    ...ROBOTS_ALLOW.map((p) => `Allow: ${p}`),
    ...ROBOTS_DISALLOW.map((p) => `Disallow: ${p}`),
    '',
    `Sitemap: ${origin}/sitemap.xml`,
    '',
  ].join('\n')
}

/** Markdown bullet, keeping a title from breaking the list or the link syntax. */
function bullet(origin: string, e: IndexEntry, note?: string): string {
  const title = (e.title ?? e.path).replace(/[[\]\s]+/g, ' ').trim()
  return `- [${title}](${origin}${e.path})${note ? `: ${note}` : ''}`
}

/**
 * llms.txt (llmstxt.org): a plain Markdown map of the store for AI assistants and
 * answer engines. Title, one-line summary, then the store's sections as link lists.
 */
export function llmsTxt(
  origin: string,
  store: { name: string; description: string },
  index: StoreIndex,
  /** Published knowledge base facts (Agentic sales → Knowledge base), one line each. */
  facts: string[] = [],
): string {
  const copy = seoContent.llms
  const shown = index.products.slice(0, LLMS_PRODUCT_LIMIT)
  const hidden = index.products.length - shown.length
  const section = (heading: string, lines: string[]) =>
    lines.length ? [`## ${heading}`, '', ...lines, ''] : []
  return [
    `# ${store.name}`,
    '',
    ...(store.description ? [`> ${store.description.replace(/\s+/g, ' ')}`, ''] : []),
    ...section(
      copy.about,
      facts.map((f) => `- ${f.replace(/\s+/g, ' ')}`),
    ),
    ...section(
      copy.collections,
      index.collections.map((c) => bullet(origin, c)),
    ),
    ...section(copy.products, [
      ...shown.map((p) =>
        bullet(origin, p, p.fromPaise === null ? undefined : copy.price(formatMoney(p.fromPaise))),
      ),
      ...(hidden > 0 ? [copy.more(hidden)] : []),
    ]),
    ...section(
      copy.pages,
      index.pages.map((p) => bullet(origin, p)),
    ),
    ...section(
      copy.blog,
      index.blog.map((b) => bullet(origin, b)),
    ),
    ...section(copy.agents, [copy.agentsLine(`${origin}/api/mcp`), copy.markdownLine(origin)]),
    `## ${copy.sitemap}`,
    '',
    `- [sitemap.xml](${origin}/sitemap.xml)`,
    '',
  ].join('\n')
}
