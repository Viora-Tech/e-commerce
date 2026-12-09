/** SOURCE OF TRUTH: Meta catalog reconcile tests — WHAT: which stale items go, and the guards / WHY: a wrong delete empties a merchant's catalog */
import { describe, expect, it } from 'vitest'
import {
  type CatalogEntry,
  metaCatalogEntries,
  reconcileDue,
  reconcileMetaCatalog,
  staleCatalogIds,
} from './reconcile'

const APP = { appId: 'app1', appSecret: 'meta-secret' }
const KEEP_ID = '01a2b3c4-0000-7000-8000-000000000001'
const OLD_A = '01a17e45-d9c9-77bf-af9c-1d2e750a9a01'
const OLD_B = '01a183e1-a856-708d-b250-d185596c2332'
const HOSTS = new Set(['www.waimers.in', 'waimers.koomerce.app'])

type Call = { url: string; method: string; body: string }

/** A pretend Graph API: the catalog's items in pages of `pageSize`, and items_batch. */
function graphFake(items: { retailer_id?: string; url?: string }[], pageSize = 2) {
  const calls: Call[] = []
  const fake = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input)
    calls.push({ url, method: init?.method ?? 'GET', body: init?.body ? String(init.body) : '' })
    const json = (body: unknown) =>
      new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } })
    if (url.includes('/items_batch')) return json({ handles: ['h1'] })
    if (url.includes('/products?')) {
      const after = new URL(url).searchParams.get('after')
      const start = after ? Number(after) : 0
      const end = start + pageSize
      return json({
        data: items.slice(start, end),
        paging:
          end < items.length
            ? { cursors: { after: String(end) }, next: 'https://graph.facebook.com/next' }
            : { cursors: { after: String(end) } },
      })
    }
    return new Response(JSON.stringify({ error: { message: 'unexpected' } }), { status: 500 })
  }) as typeof fetch
  return { fetch: fake, calls }
}

const deletedIds = (calls: Call[]) =>
  calls
    .filter((c) => c.url.includes('/items_batch'))
    .flatMap((c) =>
      (
        JSON.parse(new URLSearchParams(c.body).get('requests') ?? '[]') as {
          method: string
          data: { id: string }
        }[]
      ).map((r) => `${r.method}:${r.data.id}`),
    )

describe('staleCatalogIds', () => {
  const entries: CatalogEntry[] = [
    { retailerId: KEEP_ID, url: 'https://www.waimers.in/products/a' },
    { retailerId: OLD_A, url: 'https://waimers.koomerce.app/products/unius?variant=x' },
    { retailerId: OLD_B, url: 'https://WWW.WAIMERS.IN/products/black-lotus' },
    // Not our id format: another feed's item.
    { retailerId: 'SKU-123', url: 'https://www.waimers.in/products/sku' },
    // Our id format, but another store's link: never ours to delete.
    { retailerId: '01a00000-0000-7000-8000-000000000009', url: 'https://other.example/p' },
    // No link: cannot tell whose it is.
    { retailerId: '01a00000-0000-7000-8000-00000000000a', url: null },
    { retailerId: OLD_A, url: 'https://waimers.koomerce.app/products/unius' },
  ]

  it('picks our stale items once, by id and host, and leaves the rest', () => {
    expect(staleCatalogIds(entries, new Set([KEEP_ID]), HOSTS)).toEqual([OLD_A, OLD_B])
  })

  it('deletes nothing when the current catalog is empty', () => {
    expect(staleCatalogIds(entries, new Set(), HOSTS)).toEqual([])
  })

  it('deletes nothing without the store hostnames', () => {
    expect(staleCatalogIds(entries, new Set([KEEP_ID]), new Set())).toEqual([])
  })

  it('stops at the per-run cap', () => {
    expect(staleCatalogIds(entries, new Set([KEEP_ID]), HOSTS, 1)).toEqual([OLD_A])
  })
})

describe('reconcileMetaCatalog', () => {
  const catalog = [
    { retailer_id: KEEP_ID, url: 'https://www.waimers.in/products/a' },
    { retailer_id: OLD_A, url: 'https://waimers.koomerce.app/products/old' },
    { retailer_id: 'SKU-123', url: 'https://www.waimers.in/products/sku' },
    { url: 'https://www.waimers.in/products/no-id' },
    { retailer_id: OLD_B, url: 'https://www.waimers.in/products/old-b' },
  ]

  it('pages through the whole catalog and deletes the stale items through items_batch', async () => {
    const g = graphFake(catalog)
    const result = await reconcileMetaCatalog({
      fetch: g.fetch,
      app: APP,
      token: 'tok',
      catalogId: 'cat1',
      keep: new Set([KEEP_ID]),
      hosts: HOSTS,
    })
    expect(result).toEqual({ checked: 4, removed: 2 })
    const reads = g.calls.filter((c) => c.url.includes('/cat1/products?'))
    expect(reads).toHaveLength(3)
    expect(reads[1]?.url).toContain('after=2')
    expect(deletedIds(g.calls)).toEqual([`DELETE:${OLD_A}`, `DELETE:${OLD_B}`])
    expect(g.calls.find((c) => c.url.includes('/items_batch'))?.url).toContain('/cat1/items_batch')
  })

  it('never reads or deletes when the current catalog is empty', async () => {
    const g = graphFake(catalog)
    const result = await reconcileMetaCatalog({
      fetch: g.fetch,
      app: APP,
      token: 'tok',
      catalogId: 'cat1',
      keep: new Set(),
      hosts: HOSTS,
    })
    expect(result).toEqual({ checked: 0, removed: 0 })
    expect(g.calls).toHaveLength(0)
  })

  it('sends no batch when nothing is stale', async () => {
    const g = graphFake(catalog)
    const result = await reconcileMetaCatalog({
      fetch: g.fetch,
      app: APP,
      token: 'tok',
      catalogId: 'cat1',
      keep: new Set([KEEP_ID, OLD_A, OLD_B]),
      hosts: HOSTS,
    })
    expect(result.removed).toBe(0)
    expect(g.calls.some((c) => c.url.includes('/items_batch'))).toBe(false)
  })

  it('a failed read deletes nothing', async () => {
    const failing = (async () =>
      new Response(JSON.stringify({ error: { message: 'down' } }), { status: 500 })) as typeof fetch
    await expect(
      reconcileMetaCatalog({
        fetch: failing,
        app: APP,
        token: 'tok',
        catalogId: 'cat1',
        keep: new Set([KEEP_ID]),
        hosts: HOSTS,
      }),
    ).rejects.toThrow()
  })

  it('reads retailer_id and url only', async () => {
    const g = graphFake(catalog, 10)
    const entries = await metaCatalogEntries(g.fetch, APP, 'tok', 'cat1')
    expect(entries).toHaveLength(4)
    expect(g.calls[0]?.url).toContain('fields=retailer_id,url')
  })
})

describe('reconcileDue', () => {
  const now = new Date('2026-12-10T10:00:00Z')
  it('is due when none ran, a day passed, or the mark is unreadable', () => {
    expect(reconcileDue(null, now)).toBe(true)
    expect(reconcileDue('2026-12-09T09:59:00Z', now)).toBe(true)
    expect(reconcileDue('garbage', now)).toBe(true)
  })
  it('is not due within a day', () => {
    expect(reconcileDue('2026-12-10T04:00:00Z', now)).toBe(false)
  })
})
