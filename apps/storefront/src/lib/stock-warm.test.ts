import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { StoreVersions } from './cache-versions'

/*
 * After a sale: the recently viewed pages are drawn again one at a time, each once per version,
 * and a page counts as drawn only when its answer was good and no edit came meanwhile.
 */

const asked: string[] = []
const server = { status: 200, onRequest: (_path: string) => {}, open: 0, mostOpen: 0 }
vi.mock('node:http', () => ({
  request: (o: { path: string }, done: (r: unknown) => void) => {
    asked.push(o.path)
    server.open++
    server.mostOpen = Math.max(server.mostOpen, server.open)
    const req = Object.assign(new EventEmitter(), {
      end: () => undefined,
      destroy: () => undefined,
    })
    setTimeout(() => {
      server.onRequest(o.path)
      server.open--
      const res = Object.assign(new EventEmitter(), {
        resume: () => undefined,
        statusCode: server.status,
      })
      done(res)
      res.emit('end')
    }, 100)
    return req
  },
}))
vi.mock('@commerce/db', () => ({ storeMarkets: async () => [] }))
vi.mock('./db', () => ({ db: () => ({}) }))
const queue = vi.hoisted(() => ({ queued: 0 }))
vi.mock('./render-gate', () => ({ renderQueueStats: () => ({ running: 0, ...queue }) }))
vi.mock('@commerce/observability/logging', () => ({ logger: { info: vi.fn(), warn: vi.fn() } }))

const { redrawPage, scheduleWarm, warmAfterSale } = await import('./cache-warm')
const { earlierCopy, isPageCurrent, keptStamp, notePageCopy } = await import('./page-copies')
const { noteVisit } = await import('./recent-pages')

const g = globalThis as { __storefrontRenderCache?: unknown }
let v: StoreVersions
let n = 0
let store = ''

const page = (path: string) => ({ host: 'shop.in', proto: null, path })
const visit = (path: string) => {
  noteVisit(store, page(path))
  notePageCopy(store, `shop.in${path}`, keptStamp(store) as string)
}

beforeEach(() => {
  vi.useFakeTimers()
  store = `store-${n++}`
  asked.length = 0
  Object.assign(server, { status: 200, onRequest: () => {}, open: 0, mostOpen: 0 })
  queue.queued = 0
  v = new StoreVersions()
  v.connected()
  v.setBoundary(store, v.stamp(store) as string, null)
  g.__storefrontRenderCache = { versions: v }
})
afterEach(async () => {
  await vi.advanceTimersByTimeAsync(120_000)
  vi.useRealTimers()
})

it('draws up to 24 recently viewed pages again, one at a time, well inside the window', async () => {
  for (let i = 0; i < 30; i++) visit(`/products/${i}`)
  v.notify(store, 'stock')
  warmAfterSale(store)
  await vi.advanceTimersByTimeAsync(15_000)
  expect(asked).toHaveLength(24)
  expect(asked[0]).toBe('/products/29')
  expect(server.mostOpen).toBe(1)
  expect(isPageCurrent(store, 'shop.in/products/29')).toBe(true)
  expect(earlierCopy(store, 'shop.in/products/29')).toBeNull()
})

it('many visitors of one page start one redraw, and a page already drawn is left alone', async () => {
  visit('/')
  v.notify(store, 'stock')
  for (let i = 0; i < 50; i++) redrawPage(store, page('/'))
  await vi.advanceTimersByTimeAsync(2_000)
  expect(asked).toEqual(['/'])
  redrawPage(store, page('/'))
  await vi.advanceTimersByTimeAsync(2_000)
  expect(asked).toEqual(['/'])
})

it('a failed redraw leaves the older copy in use; one a later sale overtook is the newer copy', async () => {
  visit('/')
  const before = keptStamp(store)
  v.notify(store, 'stock')
  server.status = 500
  redrawPage(store, page('/'))
  await vi.advanceTimersByTimeAsync(2_000)
  expect(earlierCopy(store, 'shop.in/')).toBe(before)

  server.status = 200
  const drawn = v.stamp(store)
  server.onRequest = () => v.notify(store, 'stock')
  await vi.advanceTimersByTimeAsync(5_000)
  redrawPage(store, page('/'))
  await vi.advanceTimersByTimeAsync(2_000)
  expect(earlierCopy(store, 'shop.in/')).toBe(drawn)
})

it('an edit during a redraw leaves no copy to show', async () => {
  visit('/')
  v.notify(store, 'stock')
  server.onRequest = () => v.notify(store, 'hard')
  redrawPage(store, page('/'))
  await vi.advanceTimersByTimeAsync(2_000)
  expect(asked).toEqual(['/'])
  expect(earlierCopy(store, 'shop.in/')).toBeNull()
  expect(isPageCurrent(store, 'shop.in/')).toBe(false)
})

it('a run of sales starts a pass at most every ten seconds', async () => {
  visit('/')
  for (let s = 0; s < 30; s++) {
    v.notify(store, 'stock')
    warmAfterSale(store)
    await vi.advanceTimersByTimeAsync(1_000)
  }
  expect(asked.length).toBeGreaterThanOrEqual(2)
  expect(asked.length).toBeLessThanOrEqual(3)
})

it('waits while shoppers’ own renders are queued', async () => {
  visit('/')
  v.notify(store, 'stock')
  queue.queued = 3
  redrawPage(store, page('/'))
  await vi.advanceTimersByTimeAsync(5_000)
  expect(asked).toEqual([])
  queue.queued = 0
  await vi.advanceTimersByTimeAsync(2_000)
  expect(asked).toEqual(['/'])
})

it('leaves the pages to the edit’s own warm when an edit follows', async () => {
  visit('/')
  v.notify(store, 'stock')
  warmAfterSale(store)
  v.notify(store, 'hard')
  scheduleWarm(store)
  await vi.advanceTimersByTimeAsync(20_000)
  expect(asked).toEqual(['/'])
})
