import { browseProducts } from '@commerce/core'
import {
  parseBrowseFilters,
  parseBrowseSort,
  parsePage,
  parseUnavailable,
  type SearchParamsInput,
} from '@commerce/core/browse'
import type { Metadata } from 'next'
import PixelTrack from '@/components/analytics/pixel-track'
import SearchBeacon from '@/components/analytics/search-beacon'
import MainSearch from '@/components/search/main-search'
import { SEARCH_SORTS } from '@/data/browse'
import { SEARCH_PER_PAGE, searchContent } from '@/data/search'
import { blocksBrowseView } from '@/lib/blocks-browse-view'
import { listCardProducts } from '@/lib/catalog'
import { digest } from '@/lib/liquid-cache'
import { storeRead } from '@/lib/store-cache'
import '@/lib/search-engine'
import { renderTemplate } from '@/lib/template-render'

type Params = {
  params: Promise<{ storeId: string }>
  searchParams: Promise<SearchParamsInput>
}

const text = (v: string | string[] | undefined) => (typeof v === 'string' ? v : (v?.[0] ?? ''))

export async function generateMetadata({
  searchParams,
}: Pick<Params, 'searchParams'>): Promise<Metadata> {
  const q = text((await searchParams).q).trim()
  // Result pages are thin and endless; Shopify keeps them out of the index too.
  return {
    title: q ? searchContent.titleFor(q) : searchContent.title,
    robots: { index: false, follow: true },
  }
}

export default async function SearchPage({ params, searchParams }: Params) {
  const { storeId } = await params
  const query = await searchParams
  const q = text(query.q).trim().slice(0, 100)
  const filters = parseBrowseFilters(query)
  const sort = parseBrowseSort(query.sort_by, SEARCH_SORTS, 'relevance')
  const page = parsePage(query.page)
  const unavailable = parseUnavailable(query['options[unavailable_products]'])
  // The same search is the same page for everyone: cached per store version.
  const { result, products } = q
    ? await storeRead(
        storeId,
        `search|${digest([q, filters, sort, page, unavailable])}`,
        async (tx) => {
          const result = await browseProducts(tx, {
            query: q,
            storeId,
            filters,
            sort,
            page,
            perPage: SEARCH_PER_PAGE,
            unavailable,
          })
          const products = await listCardProducts(tx, SEARCH_PER_PAGE, undefined, result.handles)
          return { result, products }
        },
      )
    : { result: null, products: [] }
  const rendered = await renderTemplate(storeId, 'search', {
    view: text(query.view) || undefined,
    // The Blocks theme's search page blocks draw the same results from plain data.
    browseView: blocksBrowseView({
      kind: 'search',
      path: '/search',
      q,
      title: q ? searchContent.titleFor(q) : searchContent.title,
      products,
      result,
      filters,
      sort,
      defaultSort: 'relevance',
      sorts: SEARCH_SORTS,
      page,
      perPage: SEARCH_PER_PAGE,
    }),
    renderers: {
      MainSearch: (settings) => (
        <MainSearch
          storeId={storeId}
          query={q}
          products={products}
          result={result}
          filters={filters}
          sort={sort}
          page={page}
          settings={settings}
        />
      ),
    },
  })
  // Search & discovery: the search and its result count, sent from the browser after paint (and
  // only after a yes to analytics), so the cached results never wait on it.
  return (
    <>
      {rendered}
      {q && result ? <SearchBeacon query={q} results={result.total} /> : null}
      {/* Pixels app: Meta's Search (sent only after a yes to marketing). */}
      {q ? <PixelTrack event={{ name: 'Search', searchString: q }} /> : null}
    </>
  )
}
