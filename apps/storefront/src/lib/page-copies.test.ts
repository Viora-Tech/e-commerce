import { beforeEach, describe, expect, it } from 'vitest'
import { StoreVersions } from './cache-versions'
import {
  earlierCopy,
  isPageCurrent,
  keptStamp,
  mayShowEarlierCopy,
  notePageCopy,
  pageKey,
} from './page-copies'

const A = '01a0de8f-0350-7522-8375-547613dcae7f'
const B = '75e01395-6ec0-b430-6e53-5cff76fa525d'
const g = globalThis as { __storefrontRenderCache?: unknown; __storefrontPageCopies?: unknown }

let v: StoreVersions
const draw = (storeId: string, key: string) => notePageCopy(storeId, key, keptStamp(storeId) ?? '')

beforeEach(() => {
  v = new StoreVersions()
  v.connected()
  for (const id of [A, B]) v.setBoundary(id, v.stamp(id) as string, null)
  g.__storefrontRenderCache = { versions: v }
  g.__storefrontPageCopies = undefined
})

describe('earlierCopy', () => {
  it('after a sale gives the version the page was last drawn in, until it is drawn again', () => {
    draw(A, 'shop.in/')
    const drawn = v.stamp(A)
    expect(earlierCopy(A, 'shop.in/')).toBeNull()
    v.notify(A, 'stock')
    expect(earlierCopy(A, 'shop.in/')).toBe(drawn)
    expect(isPageCurrent(A, 'shop.in/')).toBe(false)
    draw(A, 'shop.in/')
    expect(isPageCurrent(A, 'shop.in/')).toBe(true)
    expect(earlierCopy(A, 'shop.in/')).toBeNull()
    // The next sale: the newer copy, never the first one again.
    v.notify(A, 'stock')
    expect(earlierCopy(A, 'shop.in/')).not.toBe(drawn)
  })

  it('never after an edit, nor for another store, host or market path', () => {
    draw(A, 'shop.in/')
    v.notify(A, 'stock')
    v.notify(B, 'stock')
    for (const key of ['us.shop.in/', 'shop.in/ae', 'shop.in/?filter.v.availability=1'])
      expect(earlierCopy(A, key)).toBeNull()
    expect(earlierCopy(B, 'shop.in/')).toBeNull()
    v.notify(A, 'hard')
    expect(earlierCopy(A, 'shop.in/')).toBeNull()
    expect(keptStamp(A)).toBeNull()
  })

  it('gives nothing with caching off or the listener lost', () => {
    draw(A, 'shop.in/')
    v.notify(A, 'stock')
    v.disconnected()
    expect(earlierCopy(A, 'shop.in/')).toBeNull()
    g.__storefrontRenderCache = undefined
    expect(earlierCopy(A, 'shop.in/')).toBeNull()
    expect(keptStamp(A)).toBeNull()
  })

  it('remembers a bounded number of pages', () => {
    for (let i = 0; i < 2_000; i++) draw(A, `shop.in/products/${i}`)
    const pages = (g.__storefrontPageCopies as Map<string, Map<string, string>>).get(A)
    expect(pages?.size).toBe(500)
  })
})

describe('mayShowEarlierCopy', () => {
  const visit = {
    method: 'GET',
    sharedPage: true,
    personal: false,
    signedIn: false,
    savedMarket: false,
    sectionRendering: false,
    otherService: false,
  }

  it('is for a plain view of a shared page only', () => {
    expect(mayShowEarlierCopy(visit)).toBe(true)
    expect(mayShowEarlierCopy({ ...visit, method: 'POST' })).toBe(false)
    expect(mayShowEarlierCopy({ ...visit, sharedPage: false })).toBe(false)
    for (const no of [
      'personal',
      'signedIn',
      'savedMarket',
      'sectionRendering',
      'otherService',
    ] as const)
      expect(mayShowEarlierCopy({ ...visit, [no]: true })).toBe(false)
  })
})

it('names a page by its host, path and listing filters', () => {
  expect(pageKey({ host: 'shop.in', path: '/ae/' })).toBe('shop.in/ae/')
  expect(pageKey({ host: 'shop.in', path: '/x', listing: 'page=2' })).toBe('shop.in/x?page=2')
})
