/** SOURCE OF TRUTH: Meta catalog reconcile — WHAT: delete catalog items we sent once but no longer list / WHY: items whose listing rows were lost (store reset, disconnect, deleted ids) are never removed by the normal sync */
/**
 * The normal sync deletes only items it remembers sending (`channel_listing`). When those rows go
 * while the Meta catalog keeps the items (a store reset before a fresh Shopify import, a
 * disconnect and reconnect to the same catalog, or a failed background delete on Meta's side),
 * the items stay in the catalog for good: old variants with old links, prices and stock.
 *
 * Once a day this reads every item in the catalog and deletes the ones that look like ours
 * but are not in the catalog we just built. Guards, all of which must pass for an item to go:
 *
 * - the current build has items (an empty or failed build never wipes the catalog);
 * - the item's `retailer_id` is one of our ids (a UUID: we key items by variant id);
 * - the item's link points at one of this store's hostnames (a catalog shared with another store
 *   or filled by another feed keeps those items);
 * - at most `RECONCILE_MAX_DELETES` per run; the rest go on the next run.
 */
import { graph, type MetaApp, metaPushItems } from './providers'

/** How often a connected Meta catalog is reconciled (the sync itself runs every 6 hours). */
export const RECONCILE_EVERY_MS = 24 * 60 * 60_000
/** Deletes per run at most; a bigger backlog is cleared over the next days. */
export const RECONCILE_MAX_DELETES = 3000
/** Items per page, and pages per run (20,000 items): the read stays a handful of calls. */
const PAGE_SIZE = 500
const MAX_PAGES = 40

/** Our item ids: variant UUIDs. */
const OUR_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export type CatalogEntry = { retailerId: string; url: string | null }

const hostOf = (url: string | null): string | null => {
  if (!url) return null
  try {
    return new URL(url).hostname.toLowerCase()
  } catch {
    return null
  }
}

/**
 * The catalog items to delete: ours by id and by link host, and not in `keep`. Pure, so the
 * guards are tested without a platform.
 */
export function staleCatalogIds(
  entries: CatalogEntry[],
  keep: ReadonlySet<string>,
  hosts: ReadonlySet<string>,
  max = RECONCILE_MAX_DELETES,
): string[] {
  if (!keep.size || !hosts.size) return []
  const stale = new Set<string>()
  for (const e of entries) {
    if (stale.size >= max) break
    if (!OUR_ID.test(e.retailerId) || keep.has(e.retailerId)) continue
    const host = hostOf(e.url)
    if (host && hosts.has(host)) stale.add(e.retailerId)
  }
  return [...stale]
}

/** Every item in the catalog (up to `MAX_PAGES` pages): its retailer id and link. */
export async function metaCatalogEntries(
  fetchImpl: typeof fetch,
  app: MetaApp,
  token: string,
  catalogId: string,
): Promise<CatalogEntry[]> {
  type Page = {
    data?: { retailer_id?: string; url?: string }[]
    paging?: { cursors?: { after?: string }; next?: string }
  }
  const base = `/${catalogId}/products?fields=retailer_id,url&limit=${PAGE_SIZE}`
  const entries: CatalogEntry[] = []
  let path: string | null = base
  for (let page = 0; page < MAX_PAGES && path; page += 1) {
    const body: Page = await graph<Page>(fetchImpl, app, token, path)
    for (const item of body.data ?? [])
      if (item.retailer_id) entries.push({ retailerId: item.retailer_id, url: item.url ?? null })
    const after = body.paging?.next ? body.paging.cursors?.after : undefined
    path = after ? `${base}&after=${encodeURIComponent(after)}` : null
  }
  return entries
}

export type ReconcileResult = { checked: number; removed: number }

/**
 * Deletes the catalog's stale items (see the file comment). `keep` is the ids of the catalog
 * just built; `hosts` the store's hostnames. Never deletes anything when `keep` is empty.
 */
export async function reconcileMetaCatalog(input: {
  fetch: typeof fetch
  app: MetaApp
  token: string
  catalogId: string
  keep: ReadonlySet<string>
  hosts: ReadonlySet<string>
  max?: number
}): Promise<ReconcileResult> {
  if (!input.keep.size || !input.hosts.size || !input.catalogId) return { checked: 0, removed: 0 }
  const entries = await metaCatalogEntries(input.fetch, input.app, input.token, input.catalogId)
  const stale = staleCatalogIds(entries, input.keep, input.hosts, input.max)
  if (stale.length)
    await metaPushItems(input.fetch, input.app, input.token, input.catalogId, [], stale)
  return { checked: entries.length, removed: stale.length }
}

/** A reconcile is due when none ran yet, or the last one is a day old. */
export const reconcileDue = (reconciledAt: string | null, now: Date): boolean =>
  !reconciledAt || !(now.getTime() - Date.parse(reconciledAt) < RECONCILE_EVERY_MS)
