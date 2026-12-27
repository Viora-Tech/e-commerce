import { browseProducts } from '@commerce/core'
import {
  type BrowseSort,
  hasActiveFilters,
  parseBrowseFilters,
  parseBrowseSort,
  parsePage,
  type SearchParamsInput,
} from '@commerce/core/browse'
import type { CollectionSort } from '@commerce/core/collections'
import { store } from '@commerce/db'
import { parseRichText, richTextToPlainText } from '@commerce/richtext'
import { eq } from 'drizzle-orm'
import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import MainCollection from '@/components/collections/main-collection'
import JsonLd from '@/components/seo/json-ld'
import { COLLECTION_SORTS } from '@/data/browse'
import { COLLECTION_PER_PAGE } from '@/data/collections'
import { AUTO_DESCRIPTION_PRODUCTS } from '@/data/seo'
import { blocksBrowseView } from '@/lib/blocks-browse-view'
import { listCardProducts } from '@/lib/catalog'
import { collectionLeadTitles, getCollectionByHandle } from '@/lib/collections'
import { digest } from '@/lib/liquid-cache'
import {
  collectionDescription,
  collectionGraph,
  marketCanonical,
  pastLastPage,
  requestOrigin,
} from '@/lib/seo'
import { pagedTitle } from '@/lib/seo-merchant'
import { storeShareImages } from '@/lib/share-image'
import { storeRead } from '@/lib/store-cache'
import { renderTemplate } from '@/lib/template-render'

type Params = {
  params: Promise<{ storeId: string; handle: string }>
  searchParams: Promise<SearchParamsInput>
}

/** The merchant's saved collection order, in the storefront's `sort_by` vocabulary. */
const DEFAULT_SORT: Record<CollectionSort, BrowseSort> = {
  manual: 'manual',
  title_asc: 'title-ascending',
  title_desc: 'title-descending',
  price_asc: 'price-ascending',
  price_desc: 'price-descending',
  created_desc: 'created-descending',
}

/**
 * One collection page (with its filters, sort and page) as shoppers see it. The same for
 * everyone, so cached per store version; `generateMetadata` and the page share the entry.
 */
function loadCollectionView(storeId: string, handle: string, query: SearchParamsInput) {
  const page = parsePage(query.page)
  const filters = parseBrowseFilters(query)
  const view = [handle, page, filters, query.sort_by ?? null, query.sort ?? null]
  return storeRead(storeId, `collection-page|${digest(view)}`, async (tx) => {
    const found = await getCollectionByHandle(tx, handle)
    if (!found) return null
    const defaultSort = DEFAULT_SORT[found.sortOrder]
    // `sort` is the old parameter; links shared before sort_by keep working.
    const legacy =
      typeof query.sort === 'string' ? DEFAULT_SORT[query.sort as CollectionSort] : undefined
    const sort = parseBrowseSort(query.sort_by ?? legacy, COLLECTION_SORTS, defaultSort)
    const result = await browseProducts(tx, {
      collectionId: found.id || undefined,
      // Names the store, so its filter settings come with the listing.
      storeId,
      filters,
      sort,
      page,
      perPage: COLLECTION_PER_PAGE,
    })
    const products = await listCardProducts(tx, COLLECTION_PER_PAGE, undefined, result.handles)
    return { collection: found, result, products, sort, defaultSort }
  })
}

export async function generateMetadata({ params, searchParams }: Params): Promise<Metadata> {
  const { storeId, handle } = await params
  const found = await storeRead(storeId, `collection|${handle}`, (tx) =>
    getCollectionByHandle(tx, handle),
  )
  if (!found) return {}
  const query = await searchParams
  // Page 2 and on say so ("Accessories – Page 2"): each is its own indexed page.
  const title = pagedTitle(found.seoTitle || found.title, parsePage(query.page))
  const plain = richTextToPlainText(parseRichText(found.description))
  // Only read when the merchant wrote nothing: the store name and first products for the
  // description written for them.
  const facts =
    found.seoDescription || plain.trim()
      ? null
      : await storeRead(storeId, `collection-seo|${handle}`, async (tx) => {
          const [s] = await tx.select({ name: store.name }).from(store).where(eq(store.id, storeId))
          const products = await collectionLeadTitles(tx, found, AUTO_DESCRIPTION_PRODUCTS)
          return { storeName: s?.name ?? '', products }
        })
  const description = collectionDescription({
    seoDescription: found.seoDescription,
    plain,
    title: found.title,
    storeName: facts?.storeName ?? '',
    products: facts?.products ?? [],
  })
  // Filtered and re-sorted views are the same collection: they point at the plain
  // page and stay out of the index, as Shopify's do.
  const url = await marketCanonical(`/collections/${found.handle}`, parsePage(query.page))
  const variant = hasActiveFilters(parseBrowseFilters(query)) || query.sort_by !== undefined
  // An empty collection says only "nothing here yet": Google files it as a soft 404. It stays
  // up for shoppers and links, out of the index (and the sitemap) until it has products.
  const empty = !variant && (await loadCollectionView(storeId, handle, query))?.result.total === 0
  const image = found.imageUrl ? [{ url: found.imageUrl, alt: found.title }] : undefined
  return {
    title,
    // Always the collection's own (written for the merchant when empty), never the store's.
    ...(description ? { description } : {}),
    alternates: { canonical: url },
    openGraph: {
      type: 'website',
      url,
      title,
      description,
      images: image ?? (await storeShareImages(storeId)),
    },
    twitter: { card: image ? 'summary_large_image' : 'summary', title, description },
    ...(variant || empty ? { robots: { index: false, follow: true } } : {}),
  }
}

export default async function CollectionPage({ params, searchParams }: Params) {
  const { storeId, handle } = await params
  const query = await searchParams
  const page = parsePage(query.page)
  const filters = parseBrowseFilters(query)
  const data = await loadCollectionView(storeId, handle, query)
  // Past the last page there is nothing to list: a 404, not a copy of the empty page under every
  // `?page=` Google tries (Search Console filed them as duplicates choosing another canonical).
  if (!data || pastLastPage(page, data.result.handles.length)) notFound()
  const origin = await requestOrigin()
  let blocksListing = false
  const rendered = await renderTemplate(storeId, 'collection', {
    onSections: (types) => {
      blocksListing = types.has('BlocksMainCollection')
    },
    suffix: data.collection.templateSuffix,
    sources: { collectionId: data.collection.id || undefined },
    view: typeof query.view === 'string' ? query.view : undefined,
    // The Blocks theme's collection blocks draw the same listing from plain data.
    browseView: blocksBrowseView({
      kind: 'collection',
      path: `/collections/${data.collection.handle}`,
      title: data.collection.title,
      description: data.collection.description,
      imageUrl: data.collection.imageUrl,
      imageVariants: data.collection.imageVariants,
      products: data.products,
      result: data.result,
      filters,
      sort: data.sort,
      defaultSort: data.defaultSort,
      sorts: COLLECTION_SORTS,
      page,
      perPage: COLLECTION_PER_PAGE,
    }),
    renderers: {
      MainCollection: (settings) => (
        <MainCollection
          storeId={storeId}
          origin={origin}
          collection={data.collection}
          products={data.products}
          result={data.result}
          filters={filters}
          sort={data.sort}
          defaultSort={data.defaultSort}
          page={page}
          settings={settings}
        />
      ),
    },
  })
  return (
    <>
      {/* `MainCollection` writes this itself; the Blocks collection page only draws. */}
      {blocksListing ? (
        <JsonLd
          data={collectionGraph(
            {
              handle: data.collection.handle,
              title: data.collection.title,
              description:
                data.collection.seoDescription ||
                richTextToPlainText(parseRichText(data.collection.description))
                  .replace(/\s+/g, ' ')
                  .trim() ||
                undefined,
            },
            data.products,
            (page - 1) * COLLECTION_PER_PAGE + 1,
            data.result.total,
            origin,
          )}
        />
      ) : null}
      {rendered}
    </>
  )
}
