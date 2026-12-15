import { expect, it, vi } from 'vitest'

/*
 * A request right after a change keeps nothing: the store's next scheduled change is not known
 * yet. The warmer waits for it first, so its first page is kept like the rest.
 */

vi.mock('react', () => ({ cache: <T>(fn: T) => fn }))
vi.mock('@commerce/config', () => ({ loadEnv: () => ({ STOREFRONT_CACHE_MB: 8 }) }))
vi.mock('@commerce/core', () => ({ nextScheduledChange: async () => null }))
vi.mock('@commerce/observability/logging', () => ({ logger: { error: vi.fn() } }))
vi.mock('./market-catalog', () => ({ requestCatalogId: async () => null }))
vi.mock('./store-context', () => ({
  inStore: async <T>(_storeId: string, fn: (tx: unknown) => Promise<T>) => {
    await new Promise((r) => setTimeout(r, 5))
    return fn({})
  },
}))
vi.mock('./store-changes', () => ({
  storeChanges: () => ({ subscribe: (l: { onLive: () => void }) => l.onLive() }),
}))
const hook = vi.hoisted(() => ({ ready: async (_storeId: string) => {} }))
vi.mock('./cache-warm', () => ({
  scheduleWarm: vi.fn(),
  WARM_QUIET_MS: 0,
  beforeWarm: (fn: (storeId: string) => Promise<void>) => {
    hook.ready = fn
  },
}))

const { cachedForStore } = await import('./store-cache')

it('keeps the first page drawn after a warm got ready, not one drawn before', async () => {
  const load = vi.fn(async () => 'html')
  await cachedForStore('cold', 'home', load)
  await hook.ready('cold')
  await cachedForStore('cold', 'home', load)
  expect(load).toHaveBeenCalledTimes(2)

  load.mockClear()
  await hook.ready('warm')
  await cachedForStore('warm', 'home', load)
  await cachedForStore('warm', 'home', load)
  expect(load).toHaveBeenCalledTimes(1)
})
