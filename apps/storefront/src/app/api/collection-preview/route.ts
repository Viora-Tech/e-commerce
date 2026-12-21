import { catalogueClosed, toSuggestion } from '@/lib/catalog-api'
import { collectionCards, getCollectionByHandle, listCollections } from '@/lib/collections'
import { lineThumb } from '@/lib/line-thumb'
import { clientIp, rateLimited, retryAfterSeconds } from '@/lib/rate-limit'
import { withEvlog } from '@/lib/request-log'
import { inStore } from '@/lib/store-context'

/** A shopper running along a menu asks once per link. */
const PREVIEW_IP_RULE = { limit: 60, windowMs: 60_000 }
const MAX_PRODUCTS = 8
const MAX_COLLECTIONS = 8

const count = (value: string | null, max: number) =>
  Math.max(0, Math.min(max, Math.floor(Number(value) || 0)))

/**
 * A collection's first products for the header's panels (a menu item pointed at, the search
 * panel before anything is typed), and with `collections=N` the store's first collections.
 * The store is the proxy's `x-store-id`.
 */
export const GET = withEvlog(async (request: Request) => {
  const storeId = request.headers.get('x-store-id')
  if (!storeId) return new Response(null, { status: 404 })
  const limit = await rateLimited(
    'collection-preview:ip',
    clientIp(request.headers),
    PREVIEW_IP_RULE,
  )
  if (!limit.ok) {
    return Response.json(
      { error: 'Too many requests. Please slow down.' },
      { status: 429, headers: { 'retry-after': String(retryAfterSeconds(limit)) } },
    )
  }
  if (await catalogueClosed(request, storeId)) return new Response(null, { status: 404 })
  const params = new URL(request.url).searchParams
  const handle = (params.get('handle') ?? '').trim().slice(0, 200)
  const products = count(params.get('limit'), MAX_PRODUCTS)
  const collections = count(params.get('collections'), MAX_COLLECTIONS)
  const body = await inStore(storeId, async (tx) => {
    const found = handle ? await getCollectionByHandle(tx, handle) : null
    const cards = found && products ? await collectionCards(tx, handle, products) : []
    const listed = collections ? await listCollections(tx) : []
    return {
      handle: found?.handle ?? handle,
      title: found?.title ?? '',
      products: cards.map((p) => toSuggestion(p, '640')),
      ...(collections
        ? {
            collections: listed
              .filter((c) => c.productCount > 0)
              .slice(0, collections)
              .map((c) => ({ handle: c.handle, title: c.title, imageUrl: lineThumb(c) })),
          }
        : {}),
    }
  })
  return Response.json(body, {
    headers: { 'cache-control': 'public, max-age=60, stale-while-revalidate=300' },
  })
})
