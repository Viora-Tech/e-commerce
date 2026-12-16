import { suggestProducts } from '@commerce/core'
import { listCardProducts } from '@/lib/catalog'
import { catalogueClosed, toSuggestion } from '@/lib/catalog-api'
import { clientIp, rateLimited, retryAfterSeconds } from '@/lib/rate-limit'
import { withEvlog } from '@/lib/request-log'
import '@/lib/search-engine'
import { inStore } from '@/lib/store-context'

/** Generous: this is autocomplete-as-you-type, so a real shopper fires it often. */
const SUGGEST_IP_RULE = { limit: 60, windowMs: 60_000 }

/**
 * Predictive search for the header: a handful of products as the shopper types.
 * The store is the proxy's `x-store-id`; results are short-lived cacheable JSON.
 */
export const GET = withEvlog(async (request: Request) => {
  const storeId = request.headers.get('x-store-id')
  if (!storeId) return new Response(null, { status: 404 })
  const ip = clientIp(request.headers)
  const limit = await rateLimited('search-suggest:ip', ip, SUGGEST_IP_RULE)
  if (!limit.ok) {
    return Response.json(
      { error: 'Too many requests. Please slow down.' },
      { status: 429, headers: { 'retry-after': String(retryAfterSeconds(limit)) } },
    )
  }
  if (await catalogueClosed(request, storeId)) return Response.json([])
  const q = (new URL(request.url).searchParams.get('q') ?? '').trim().slice(0, 100)
  const products = await inStore(storeId, async (tx) => {
    const handles = await suggestProducts(tx, q, 6, storeId)
    return listCardProducts(tx, handles.length, undefined, handles)
  })
  // The result row draws a 3rem thumbnail: the smallest generated variant, not the original.
  const body = products.map((p) => toSuggestion(p, '320'))
  return Response.json(body, {
    headers: { 'cache-control': 'public, max-age=30, stale-while-revalidate=60' },
  })
})
