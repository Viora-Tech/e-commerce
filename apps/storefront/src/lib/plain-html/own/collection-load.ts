import 'server-only'
import { browseProducts } from '@commerce/core'
import {
  activeFilters,
  type BrowseFilters,
  type BrowseSort,
  filterEntries,
  hasActiveFilters,
  parseBrowseFilters,
  parseBrowseSort,
  parsePage,
  pickedValues,
  type SearchParamsInput,
} from '@commerce/core/browse'
import type { CollectionSort } from '@commerce/core/collections'
import { tagValueLabel } from '@commerce/core/filter-config'
import { type ResolvedFilterGroup, resolveFilterGroups } from '@commerce/core/filter-groups'
import { formatMoney, formatStoreMoney } from '@commerce/money'
import { store } from '@commerce/db'
import { eq } from 'drizzle-orm'
import { headers } from 'next/headers'
import { AUTO_DESCRIPTION_PRODUCTS } from '@/data/seo'
import { listCardProducts } from '../../catalog'
import { collectionLeadTitles, getCollectionByHandle } from '../../collections'
import { marketPricingFor } from '../../market-pricing'
import { MARKET_HEADERS } from '../../markets'
import { collectionDescription, collectionGraph, marketCanonical, pastLastPage } from '../../seo'
import { pagedTitle } from '../../seo-merchant'
import { inStore } from '../../store-context'
import type { PlainCollection, PlainFilterGroup } from './collection'

/** The merchant's saved collection order, in the storefront's `sort_by` vocabulary. */
const DEFAULT_SORT: Record<CollectionSort, BrowseSort> = {
  manual: 'manual',
  title_asc: 'title-ascending',
  title_desc: 'title-descending',
  price_asc: 'price-ascending',
  price_desc: 'price-descending',
  created_desc: 'created-descending',
}

export const COLLECTION_SORTS: BrowseSort[] = [
  'manual',
  'best-selling',
  'title-ascending',
  'title-descending',
  'price-ascending',
  'price-descending',
  'created-descending',
]

const PER_PAGE = 24

/** The drawer's name for a group the merchant did not name (`FilterForm`). */
const DEFAULT_TITLE: Record<string, string> = {
  availability: 'Availability',
  giftCard: 'Type of item',
  price: 'Price',
  productType: 'Product type',
  vendor: 'Brand',
  tags: 'Tags',
}

function valueLabel(g: ResolvedFilterGroup, value: string): string | undefined {
  if (g.source === 'availability') return value === '1' ? 'In stock' : 'Out of stock'
  if (g.source === 'giftCard') return value === '1' ? 'Gift cards' : 'Products'
  if (g.type === 'boolean') return value === '1' ? 'Yes' : 'No'
  return undefined
}

/** The request's search params as Next hands them to a page (repeated keys as a list). */
function queryOf(search: URLSearchParams): SearchParamsInput {
  const out: Record<string, string | string[]> = {}
  for (const [k, v] of search) {
    const had = out[k]
    out[k] = had === undefined ? v : Array.isArray(had) ? [...had, v] : [had, v]
  }
  return out
}

/** Decoded like a page's route param; a malformed escape stays as it came. */
function decoded(raw: string): string {
  try {
    return decodeURIComponent(raw)
  } catch {
    return raw
  }
}

export type PlainCollectionSeo = {
  title: string
  description: string | undefined
  canonical: string
  jsonLd: unknown
  /** `noindex, follow`: a filtered or re-sorted view, or an empty collection. */
  robots: string | null
  images: { url: string; alt: string }[] | undefined
}

/**
 * A collection page's data, as `app/-s/[storeId]/collections/[handle]/page.tsx` reads it (with its
 * metadata); `skip` when the page is React's for now or a 404.
 */
export async function loadPlainCollection(
  storeId: string,
  rawHandle: string,
  search: URLSearchParams,
  origin: string,
  storeName: string,
): Promise<
  | { collection: PlainCollection; suffix: string | null; seo: PlainCollectionSeo }
  | { skip: string }
> {
  if (search.has('view')) return { skip: 'collection-view' }
  const handle = decoded(rawHandle)
  // Shopify handles with other scripts resolve through their ASCII slug; not ported yet.
  if (/[^\x20-\x7e]/.test(handle)) return { skip: 'collection-handle' }
  const h = await headers()
  if (await marketPricingFor(storeId, h.get(MARKET_HEADERS.id))) return { skip: 'collection-market' }
  const query = queryOf(search)
  const page = parsePage(query.page)
  const filters = parseBrowseFilters(query)
  const data = await inStore(storeId, async (tx) => {
    const found = await getCollectionByHandle(tx, handle)
    if (!found) return null
    if (found.description !== null && found.description !== '') return 'description' as const
    const defaultSort = DEFAULT_SORT[found.sortOrder]
    const legacy =
      typeof query.sort === 'string' ? DEFAULT_SORT[query.sort as CollectionSort] : undefined
    const sort = parseBrowseSort(query.sort_by ?? legacy, COLLECTION_SORTS, defaultSort)
    const result = await browseProducts(tx, {
      collectionId: found.id || undefined,
      storeId,
      filters,
      sort,
      page,
      perPage: PER_PAGE,
    })
    const products = await listCardProducts(tx, PER_PAGE, undefined, result.handles)
    const [s] = await tx
      .select({ moneyFormat: store.moneyFormat })
      .from(store)
      .where(eq(store.id, storeId))
    const lead = found.seoDescription
      ? []
      : await collectionLeadTitles(tx, found, AUTO_DESCRIPTION_PRODUCTS)
    return { found, result, products, sort, defaultSort, moneyFormat: s?.moneyFormat ?? null, lead }
  })
  if (!data) return { skip: 'not-found' }
  if (data === 'description') return { skip: 'collection-description' }
  const { found, result, products, sort, defaultSort, moneyFormat, lead } = data
  if (pastLastPage(page, result.handles.length)) return { skip: 'not-found' }

  const sortParam = sort === defaultSort ? null : sort
  const path = `/collections/${found.handle}`
  const hrefWith = (f: BrowseFilters) => {
    const params = new URLSearchParams()
    for (const [k, v] of filterEntries(f)) params.append(k, v)
    if (sortParam) params.set('sort_by', sortParam)
    const qs = params.toString()
    return qs ? `${path}?${qs}` : path
  }
  const groups: PlainFilterGroup[] = resolveFilterGroups(
    result.facets,
    result.filterConfig,
    'theme',
  ).map((g) => {
    const picked = pickedValues(filters, g.slot)
    const price = g.type === 'price_range'
    const max = g.priceMax ?? 0
    return {
      title: g.label ?? DEFAULT_TITLE[g.source] ?? g.id,
      open:
        g.source === 'availability' ||
        (price ? filters.priceMin !== null || filters.priceMax !== null : picked.length > 0),
      param: g.param,
      values: price
        ? []
        : g.values.map((v) => ({
            value: v.value,
            label: v.label ?? valueLabel(g, v.value) ?? v.value,
            count: v.count,
            checked: picked.includes(v.value),
          })),
      price: price
        ? {
            maxLabel: formatStoreMoney(max, moneyFormat),
            placeholder: String(Math.ceil(max / 100)),
            min: filters.priceMin === null ? '' : String(filters.priceMin / 100),
            max: filters.priceMax === null ? '' : String(filters.priceMax / 100),
          }
        : null,
    }
  })
  const chips = activeFilters(filters).map((c) => {
    let label = c.value
    if (c.kind === 'available') label = c.value === 'true' ? 'In stock' : 'Out of stock'
    else if (c.kind === 'giftCard') label = c.value === 'true' ? 'Gift cards' : 'Products only'
    else if (c.kind.startsWith('tagGroup:')) label = tagValueLabel(c.value)
    else if (c.kind === 'price') {
      const min = filters.priceMin === null ? null : formatMoney(filters.priceMin, 'INR')
      const max = filters.priceMax === null ? null : formatMoney(filters.priceMax, 'INR')
      label = min && max ? `${min} to ${max}` : min ? `From ${min}` : `Up to ${max}`
    } else {
      const field = result.facets.metafields.find((m) => c.kind === `metafield:${m.key}`)
      if (field?.type === 'boolean') label = `${field.name}: ${c.value === '1' ? 'Yes' : 'No'}`
    }
    return { label, href: hrefWith(c.without) }
  })

  // `generateMetadata`.
  const description = collectionDescription({
    seoDescription: found.seoDescription,
    plain: '',
    title: found.title,
    storeName,
    products: lead,
  })
  const variant = hasActiveFilters(filters) || query.sort_by !== undefined
  const empty = !variant && result.total === 0
  const jsonLd = collectionGraph(
    { handle: found.handle, title: found.title, description: found.seoDescription || undefined },
    products,
    (page - 1) * PER_PAGE + 1,
    result.total,
    origin,
  )
  return {
    collection: {
      path,
      title: found.title,
      total: result.total,
      page,
      pages: Math.max(1, Math.ceil(result.total / PER_PAGE)),
      handles: products.map((p) => p.handle),
      groups,
      entries: filterEntries(filters),
      sortParam,
      sort,
      sorts: COLLECTION_SORTS,
      chips,
      filtered: hasActiveFilters(filters),
    },
    suffix: found.templateSuffix,
    seo: {
      title: pagedTitle(found.seoTitle || found.title, page),
      description,
      canonical: await marketCanonical(path, page),
      jsonLd,
      robots: variant || empty ? 'noindex, follow' : null,
      images: found.imageUrl ? [{ url: found.imageUrl, alt: found.title }] : undefined,
    },
  }
}
