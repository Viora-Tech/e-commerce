import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

/*
 * When the store's market pages are loaded: a minute after a process first sees the store, after
 * its changes (at most every five minutes) and hourly while people visit; never on a dev server.
 */

const asked: string[] = []
vi.mock('node:http', () => ({
  request: (o: { path: string; headers: Record<string, string> }, done: (r: unknown) => void) => {
    asked.push(`${o.headers['x-forwarded-proto']}://${o.headers.host}${o.path}`)
    expect(o.headers.cookie).toBeUndefined()
    const req = Object.assign(new EventEmitter(), {
      end: () => undefined,
      destroy: () => undefined,
    })
    queueMicrotask(() => {
      const res = Object.assign(new EventEmitter(), { resume: () => undefined })
      done(res)
      res.emit('end')
    })
    return req
  },
}))
const MARKETS = vi.hoisted(() => {
  const market = (id: string, more = {}) => ({
    id,
    isPrimary: false,
    enabled: true,
    subfolder: null,
    hostname: null,
    ...more,
  })
  return [market('in', { isPrimary: true }), market('us', { hostname: 'us.shop.in' })]
})
vi.mock('@commerce/db', () => ({
  storeMarkets: async (_db: unknown, storeId: string) =>
    storeId.startsWith('one') ? MARKETS.slice(0, 1) : MARKETS,
}))
vi.mock('./db', () => ({ db: () => ({}) }))
vi.mock('./render-gate', () => ({ renderQueueStats: () => null }))
vi.mock('@commerce/observability/logging', () => ({ logger: { info: vi.fn(), warn: vi.fn() } }))

const { noteStoreOpen, scheduleWarm } = await import('./cache-warm')
const { noteVisit } = await import('./recent-pages')

const MINUTE = 60_000
const open = (storeId: string) => {
  noteVisit(storeId, { host: 'www.shop.in', proto: 'https', path: '/' })
  noteStoreOpen(storeId)
}
const HOMES = ['https://www.shop.in/', 'https://us.shop.in/']

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubEnv('NODE_ENV', 'production')
  asked.length = 0
})
afterEach(() => {
  vi.clearAllTimers()
  vi.useRealTimers()
  vi.unstubAllEnvs()
})

it('loads each market’s home a minute after the store is first opened, then hourly', async () => {
  open('first')
  open('first')
  await vi.advanceTimersByTimeAsync(59_000)
  expect(asked).toEqual([])
  await vi.advanceTimersByTimeAsync(5_000)
  expect(asked).toEqual(HOMES)
  await vi.advanceTimersByTimeAsync(50 * MINUTE)
  expect(asked).toHaveLength(2)
  await vi.advanceTimersByTimeAsync(12 * MINUTE)
  expect(asked).toHaveLength(4)
})

it('follows a change at once, then at most every five minutes', async () => {
  open('busy')
  scheduleWarm('busy')
  await vi.advanceTimersByTimeAsync(6_000)
  // The recently viewed page first, as before; then the markets.
  expect(asked).toEqual(['https://www.shop.in/', ...HOMES])
  asked.length = 0
  for (let i = 0; i < 4; i++) {
    scheduleWarm('busy')
    await vi.advanceTimersByTimeAsync(30_000)
  }
  expect(asked.filter((u) => u.includes('us.'))).toEqual([])
  await vi.advanceTimersByTimeAsync(4 * MINUTE)
  expect(asked.filter((u) => u.includes('us.'))).toHaveLength(1)
})

it('stops a day after the last visit, and starts again with the next', async () => {
  open('quiet')
  await vi.advanceTimersByTimeAsync(26 * 60 * MINUTE)
  asked.length = 0
  await vi.advanceTimersByTimeAsync(5 * 60 * MINUTE)
  expect(asked).toEqual([])
  open('quiet')
  await vi.advanceTimersByTimeAsync(2 * MINUTE)
  expect(asked).toEqual(HOMES)
})

it('does nothing more for a store with one market, or on a dev server', async () => {
  open('one')
  vi.stubEnv('NODE_ENV', 'development')
  open('dev')
  await vi.advanceTimersByTimeAsync(3 * 60 * MINUTE)
  expect(asked).toEqual([])
})
