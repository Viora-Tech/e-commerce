/**
 * What the Products pages read before they render: the same calls the Next server pages make
 * (apps/admin/src/app/(admin)/products/** and stock/inventory), as React-free query options.
 */
import { siteConfig } from '@commerce/config/site'
import { BULK_EDIT_MAX } from '@commerce/core/catalog'
import { PRODUCT_STATUSES } from '@/data/products'
import { api } from '@/lib/api-client'
import { parseListQuery, type SearchParams } from '@/lib/list-query'
import { PRODUCT_LAYOUT_COOKIE, parseProductLayout } from '@/lib/product-layout'
import { orMissing } from './orders-area-queries'
import { queryClient } from './query-client'
import { queryKeys } from './query-keys'
import { shellQuery } from './shell-queries'

/** A record id as the API takes it; other words in that spot are pages not moved yet. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function isRecordId(id: string): boolean {
  return UUID.test(id)
}

/** The shell's apps and store origin (`listApps()` and `storefrontOrigin()` in the Next pages). */
async function shellParts() {
  const data = await queryClient.ensureQueryData(shellQuery())
  return { apps: data.shell?.apps ?? [], origin: data.storefrontUrl }
}

/** One cookie's value from `document.cookie`. */
function cookie(name: string): string | undefined {
  const hit = document.cookie.split('; ').find((c) => c.startsWith(`${name}=`))
  return hit ? decodeURIComponent(hit.slice(name.length + 1)) : undefined
}

/** The Products list's first page, stats and facets for the address it opened on. */
export function productsListQuery(search: SearchParams) {
  const query = parseListQuery(search, PRODUCT_STATUSES)
  const input = {
    page: query.page,
    perPage: siteConfig.ui.rowsPerPage.default,
    search: query.query || undefined,
    status: query.status ?? undefined,
  }
  return {
    queryKey: queryKeys.products.list(input),
    queryFn: async () => {
      const [result, stats, facets, ai, parts] = await Promise.all([
        api.products.list(input),
        api.products.stats(undefined),
        api.products.facets(undefined),
        // AI is optional: any failure just hides bulk "Write with AI".
        api.ai.status(undefined).catch(() => null),
        shellParts(),
      ])
      return {
        query,
        result,
        stats,
        facets,
        aiBulk: ai?.bulkWriter ?? false,
        storefrontOrigin: parts.origin,
        automations: parts.apps.some((a) => a.installed && a.id === 'automations'),
      }
    },
  }
}

/** The product form's page read (`products.getPage`); no id is "Add product". */
export function productPageQuery(id: string | null) {
  return {
    queryKey: queryKeys.products.page(id),
    queryFn: async () => {
      const [page, parts] = await Promise.all([
        api.products.getPage(id ? { id } : {}).catch(orMissing),
        shellParts(),
      ])
      return {
        page,
        storefrontOrigin: parts.origin,
        layout: parseProductLayout(cookie(PRODUCT_LAYOUT_COOKIE)),
        apps: parts.apps
          .filter((a) => a.installed)
          .map((a) => ({ id: a.id, name: a.name, icon: a.admin.icon })),
      }
    },
  }
}

/** The product behind a variant's own page. */
export function variantProductQuery(id: string) {
  return {
    queryKey: queryKeys.products.detail(id),
    queryFn: () => api.products.get({ id }).catch(orMissing),
  }
}

/** The ids a bulk edit opened with: valid ids only, no repeats, at most the editor's limit. */
export function bulkEditIds(raw: string | undefined): string[] {
  const list = raw?.split(',') ?? []
  return [...new Set(list.filter(isRecordId))].slice(0, BULK_EDIT_MAX)
}

/** The bulk editor's sheet for those products. */
export function bulkEditSheetQuery(ids: string[]) {
  return {
    queryKey: queryKeys.products.bulkSheet(ids),
    queryFn: () => api.products.bulkEditSheet({ ids }),
  }
}

/** All collections and the store origin. */
export function collectionsListQuery() {
  return {
    queryKey: queryKeys.collections.list,
    queryFn: async () => {
      const [collections, parts] = await Promise.all([
        api.collections.list(undefined),
        shellParts(),
      ])
      return { collections, storefrontOrigin: parts.origin }
    },
  }
}

/** One collection (null when missing) and the store origin; no id is "Create collection". */
export function collectionDetailQuery(id: string | null) {
  return {
    queryKey: queryKeys.collections.detail(id),
    queryFn: async () => {
      const [collection, parts] = await Promise.all([
        id ? api.collections.get({ id }).catch(orMissing) : null,
        shellParts(),
      ])
      return { collection, storefrontOrigin: parts.origin }
    },
  }
}

/** Inventory's first page for the location and grouping in the address. */
export function inventoryQuery(search: SearchParams) {
  const query = parseListQuery(search, [] as const)
  const asked = typeof search.location === 'string' ? search.location : null
  const group: 'product' | 'variant' = search.group === 'variant' ? 'variant' : 'product'
  return {
    queryKey: queryKeys.inventory.page({ query, asked, group }),
    queryFn: async () => {
      const locations = await api.inventory.locations(undefined)
      const location =
        locations.find((l) => l.id === asked) ??
        locations.find((l) => l.fulfilsOnlineOrders) ??
        locations[0]
      const locationId = location?.id as string
      const [result, stats, facets] = await Promise.all([
        api.inventory.list({
          locationId,
          page: query.page,
          perPage: siteConfig.ui.rowsPerPage.default,
          search: query.query || undefined,
          group,
        }),
        api.inventory.stats({ locationId }),
        api.inventory.facets(undefined),
      ])
      return { query, locationId, group, locations, result, stats, facets }
    },
  }
}
