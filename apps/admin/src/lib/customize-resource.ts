import type { ProductDetail } from '@commerce/blocks'
import { formatArticleDate, readingMinutes } from '@commerce/core/blog'
import type { TemplateKey } from '@commerce/core/theme'
import { api } from '@/lib/api-client'
import { catalogCards } from './customize-catalog'
import { searchLinkTargets, searchLiveTargets } from './customize-link-targets'
import {
  articleHref,
  collectionHref,
  type LinkTarget,
  pageHref,
  productHref,
} from './customize-links'
import type { PreviewResource } from './customize-preview'

/** Templates that preview with a chosen resource, and the resource they need. */
const RESOURCE_KINDS = ['product', 'collection', 'page', 'article'] as const
export type ResourceKind = (typeof RESOURCE_KINDS)[number]

export const resourceKindOf = (key: TemplateKey): ResourceKind | null =>
  (RESOURCE_KINDS as readonly string[]).includes(key) ? (key as ResourceKind) : null

export type ResourceOption = {
  id: string
  title: string
  handle: string
  imageUrl?: string | null | undefined
  /** A blog post's blog: its address needs both handles. */
  blog?: string | undefined
}

/** `/products/a%20b` → `a b`: the handle a link target's store address ends in (`back` 1: the one before). */
function handleOfHref(href: string, back = 0): string {
  const last =
    href
      .split('?')[0]
      ?.split('/')
      .at(-1 - back) ?? ''
  try {
    return decodeURIComponent(last)
  } catch {
    return last
  }
}

/** A picker's row as the resource the preview uses. */
export const resourceOfTarget = (t: LinkTarget): ResourceOption => ({
  id: t.id,
  title: t.title,
  handle: handleOfHref(t.href),
  imageUrl: t.imageUrl,
  ...(t.kind === 'article' ? { blog: handleOfHref(t.href, 1) } : {}),
})

/** The store address a resource lives at, as the picker's rows carry it. */
export const resourceHref = (kind: ResourceKind, option: ResourceOption): string =>
  kind === 'article'
    ? articleHref(option.blog ?? '', option.handle)
    : { product: productHref, collection: collectionHref, page: pageHref }[kind](option.handle)

/**
 * What the resource picker offers for a template kind, matching `query` (blank: the first ones).
 * Products search on the server, so a big catalogue never loads whole; collections and pages
 * are small and filtered here (`searchLinkTargets`).
 */
export async function listResources(kind: ResourceKind, query = ''): Promise<ResourceOption[]> {
  const rows = await searchLinkTargets(kind, query)
  // A page whose address is the home page ("/") has no page of its own to preview a template on.
  return rows.map(resourceOfTarget).filter((o) => o.handle !== '')
}

/**
 * The resource a template opens on when the address names none: the first one the store page can
 * show, else the first one there is (a store with only drafts).
 */
export async function firstResource(kind: ResourceKind): Promise<ResourceOption | null> {
  const live = (await searchLiveTargets(kind, '')).map(resourceOfTarget).find((o) => o.handle)
  return live ?? (await listResources(kind))[0] ?? null
}

/** A post by its id, or by its two handles among the newest 100. */
async function findArticle(
  want: { id: string } | { handle: string; blog?: string | undefined },
): Promise<ResourceOption | null> {
  const option = (a: {
    id: string
    title: string
    handle: string
    blogHandle: string
    imageUrl: string | null
  }) => ({
    id: a.id,
    title: a.title,
    handle: a.handle,
    blog: a.blogHandle,
    imageUrl: a.imageUrl,
  })
  if ('id' in want) return option(await api.blog.get({ id: want.id }))
  const { rows } = await api.blog.list({ page: 1, perPage: 100, status: 'all' })
  const found = rows.find(
    (a) => a.handle === want.handle && (!want.blog || a.blogHandle === want.blog),
  )
  return found ? option(found) : null
}

/** One product, collection, page or post by its id or its handle (a page the canvas opened). */
export async function findResource(
  kind: ResourceKind,
  want: { id: string } | { handle: string; blog?: string | undefined },
): Promise<ResourceOption | null> {
  if (kind === 'article') return findArticle(want)
  if (kind === 'product' && 'id' in want) {
    const r = await api.products.list({ page: 1, perPage: 1, ids: [want.id] })
    const p = r.items[0]
    return p ? { id: p.id, title: p.title, handle: p.handle, imageUrl: p.imageUrl } : null
  }
  const rows = await listResources(kind, 'handle' in want && kind === 'product' ? want.handle : '')
  return rows.find((r) => ('id' in want ? r.id === want.id : r.handle === want.handle)) ?? null
}

type AdminProduct = NonNullable<Awaited<ReturnType<typeof api.products.get>>>

/** The admin product as the storefront's product view reads it. */
function toProductDetail(p: AdminProduct): ProductDetail {
  const valueIds = new Map(
    p.options.flatMap((o) => o.values.map((v) => [`${o.name}:${v.value}`, v.id] as const)),
  )
  return {
    id: p.id,
    handle: p.handle,
    title: p.title,
    description: p.description as ProductDetail['description'],
    vendor: p.vendor,
    productType: p.productType,
    images: p.images.map((i) => ({ url: i.url, alt: i.alt, contentType: i.contentType })),
    options: p.options,
    variants: p.variants.map((v) => {
      const available = v.trackInventory ? Math.max(0, (v.onHand ?? 0) - (v.reserved ?? 0)) : 999
      return {
        id: v.id,
        title: v.title,
        sku: v.sku,
        pricePaise: v.pricePaise,
        mrpPaise: v.mrpPaise,
        available,
        // Preview only: a real oversell-beyond-stock check needs the reserved/on_hand
        // pair from inventory_level, which this admin preview doesn't track separately.
        purchasable: available > 0 || p.preorderEnabled,
        optionValueIds: p.options.flatMap((o, i) => {
          const id = valueIds.get(`${o.name}:${v.optionValues[i]}`)
          return id ? [id] : []
        }),
        imageUrl: p.images.find((i) => i.id === v.mediaId)?.url ?? null,
        imageUrls: v.mediaIds.flatMap((id) => p.images.find((i) => i.id === id)?.url ?? []),
      }
    }),
    launchAt: p.launchAt ? new Date(p.launchAt).toISOString() : null,
    preorder: p.preorderEnabled
      ? { enabled: true, buttonLabel: p.preorderButtonLabel, shipDate: null, depositPreview: null }
      : null,
  }
}

/** Loads the chosen resource for the preview's main section. */
export async function loadResource(kind: ResourceKind, id: string): Promise<PreviewResource> {
  if (kind === 'product') {
    const p = await api.products.get({ id })
    return p ? { kind, product: toProductDetail(p) } : null
  }
  if (kind === 'collection') {
    const c = await api.collections.get({ id })
    if (!c) return null
    const rows = await api.collections.products({ collectionId: id, perPage: 24 })
    const cards = await catalogCards()
    return {
      kind,
      title: c.title,
      handle: c.handle,
      cards: rows.items.flatMap((r) => cards.filter((card) => card.handle === r.handle)),
    }
  }
  if (kind === 'article') {
    const a = await api.blog.get({ id })
    const at = new Date(a.publishedAt ?? a.updatedAt)
    const path = articleHref(a.blogHandle, a.handle)
    return {
      kind,
      handle: a.handle,
      blog: a.blogHandle,
      view: {
        title: a.title,
        author: a.author || null,
        blogHandle: a.blogHandle,
        path,
        url: path,
        publishedAt: at.toISOString(),
        dateLabel: formatArticleDate(at, 'Asia/Kolkata'),
        readingTime: `${readingMinutes(a.body)} min read`,
        imageUrl: a.imageUrl,
        imageAlt: a.imageAlt,
        body: a.body,
      },
    }
  }
  const page = await api.pages.get({ id })
  return page ? { kind, title: page.title, handle: page.handle, body: page.body } : null
}
