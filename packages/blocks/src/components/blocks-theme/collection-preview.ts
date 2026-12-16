/** One of the store's collections, for a panel that lists a few. */
export type MiniCollection = {
  handle: string
  title: string
  imageUrl: string | null
}

/** One product as the storefront's search suggestions and collection previews return it. */
export type MiniProduct = {
  handle: string
  title: string
  vendor: string | null
  pricePaise: number | null
  mrpPaise: number | null
  available: boolean
  image: { url: string; alt: string | null } | null
}

export type CollectionPreview = {
  handle: string
  title: string
  products: MiniProduct[]
  /** The store's first collections, when asked for. */
  collections?: MiniCollection[] | undefined
}

const asked = new Map<string, Promise<CollectionPreview | null>>()

/**
 * A collection's first products, from the storefront's `/api/collection-preview`; asked once per
 * page view. Null when there is no such collection or the request failed (which may be retried).
 */
export function collectionPreview(
  handle: string,
  limit: number,
  /** Also list this many of the store's collections. */
  collections = 0,
): Promise<CollectionPreview | null> {
  const key = `${limit}|${collections}|${handle}`
  const known = asked.get(key)
  if (known) return known
  const query = new URLSearchParams({ handle, limit: String(limit) })
  if (collections) query.set('collections', String(collections))
  const request = fetch(`/api/collection-preview?${query}`)
    .then((res) => (res.ok ? (res.json() as Promise<CollectionPreview>) : null))
    .catch(() => {
      asked.delete(key)
      return null
    })
  asked.set(key, request)
  return request
}
