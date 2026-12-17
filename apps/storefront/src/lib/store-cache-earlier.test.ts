import { beforeEach, expect, it, vi } from 'vitest'

/*
 * A page view the proxy answers with the copy from before the last sale reads that one version
 * throughout, and stops being allowed to the moment the store is edited.
 */

vi.mock('react', () => ({ cache: <T>(fn: T) => fn }))
vi.mock('@commerce/config', () => ({ loadEnv: () => ({ STOREFRONT_CACHE_MB: 8 }) }))
vi.mock('@commerce/core', () => ({ nextScheduledChange: async () => null }))
vi.mock('@commerce/observability/logging', () => ({ logger: { error: vi.fn() } }))
vi.mock('./market-catalog', () => ({ requestCatalogId: async () => null }))
vi.mock('./store-context', () => ({
  inStore: async <T>(_storeId: string, fn: (tx: unknown) => Promise<T>) => fn({}),
}))
type Listener = { onLive: () => void; onChange: (storeId: string, kind: string) => void }
const hub = vi.hoisted(() => ({ listener: null as unknown as Listener }))
vi.mock('./store-changes', () => ({
  storeChanges: () => ({
    subscribe: (l: Listener) => {
      hub.listener = l
      l.onLive()
    },
  }),
}))
const hook = vi.hoisted(() => ({
  ready: async (_storeId: string) => {},
  warmAfterSale: vi.fn(),
  scheduleWarm: vi.fn(),
}))
vi.mock('./cache-warm', () => ({
  scheduleWarm: hook.scheduleWarm,
  warmAfterSale: hook.warmAfterSale,
  WARM_QUIET_MS: 0,
  beforeWarm: (fn: (storeId: string) => Promise<void>) => {
    hook.ready = fn
  },
}))
const request = vi.hoisted(() => ({ headers: new Headers() }))
vi.mock('next/headers', () => ({ headers: async () => request.headers }))

const { cachedForStore } = await import('./store-cache')
const { keptStamp } = await import('./page-copies')

let stock = 0
let price = 0
const read = (storeId: string, part: string) =>
  cachedForStore(storeId, part, async () => `${part}: ${stock} left at ${price}`)
const view = (stamp: string | null) => {
  request.headers = new Headers(stamp ? { 'x-earlier-stamp': stamp } : {})
}

beforeEach(() => {
  stock = 3
  price = 100
  view(null)
  hook.scheduleWarm.mockClear()
  hook.warmAfterSale.mockClear()
})

it('reads the whole page from the earlier version; everyone else reads the current one', async () => {
  await read('s1', 'nothing')
  await hook.ready('s1')
  await read('s1', 'card')
  const before = keptStamp('s1')
  stock = 2
  hub.listener.onChange('s1', 'stock')
  expect(hook.warmAfterSale).toHaveBeenCalledWith('s1')
  expect(hook.scheduleWarm).not.toHaveBeenCalled()

  view(before)
  expect(await read('s1', 'card')).toBe('card: 3 left at 100')
  // A part the older copy never had is drawn for it and kept with it, not with the new version.
  await read('s1', 'footer')
  stock = 1
  view(null)
  expect(await read('s1', 'card')).toBe('card: 1 left at 100')
  expect(await read('s1', 'footer')).toBe('footer: 1 left at 100')
})

it('a price edit shows at once, even to a view the proxy had given an earlier copy', async () => {
  await read('s2', 'nothing')
  await hook.ready('s2')
  await read('s2', 'card')
  const before = keptStamp('s2')
  hub.listener.onChange('s2', 'stock')
  price = 90
  hub.listener.onChange('s2', 'hard')
  view(before)
  expect(await read('s2', 'card')).toBe('card: 3 left at 90')
})

it('never takes another store’s version', async () => {
  for (const id of ['s3', 's4']) {
    await read(id, 'nothing')
    await hook.ready(id)
    await read(id, 'card')
  }
  stock = 0
  hub.listener.onChange('s4', 'hard')
  view(keptStamp('s3'))
  expect(await read('s4', 'card')).toBe('card: 0 left at 100')
})
