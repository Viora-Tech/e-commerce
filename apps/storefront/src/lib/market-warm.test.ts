import type { StoreMarketRoute } from '@commerce/db'
import { describe, expect, it } from 'vitest'
import { marketPagesToWarm, marketPassAt, warmMarketPages } from './market-warm'

const market = (id: string, more: Partial<StoreMarketRoute> = {}): StoreMarketRoute => ({
  id,
  handle: id,
  isPrimary: false,
  enabled: true,
  currency: 'USD',
  locale: 'en',
  locales: [],
  subfolder: null,
  hostname: null,
  countries: [],
  ...more,
})
const visit = (host: string, path: string) => ({ host, proto: 'https', path, at: 0 })
const urls = (pages: { host: string; path: string }[]) => pages.map((p) => p.host + p.path)

describe('marketPagesToWarm', () => {
  const markets = [
    market('india', { isPrimary: true }),
    market('us', { hostname: 'us.shop.in' }),
    market('gulf', { subfolder: 'ae' }),
    market('cookie-only'),
    market('off', { enabled: false, hostname: 'off.shop.in' }),
  ]

  it('is every live market’s home at its own address, then pages viewed on market domains', () => {
    const visits = [
      visit('us.shop.in', '/products/a'),
      visit('www.shop.in', '/products/b'),
      visit('us.shop.in', '/'),
      visit('us.shop.in', '/products/c'),
      visit('us.shop.in', '/products/d'),
    ]
    expect(urls(marketPagesToWarm(markets, visits))).toEqual([
      'www.shop.in/',
      'us.shop.in/',
      'www.shop.in/ae',
      'us.shop.in/products/a',
      'us.shop.in/products/c',
    ])
  })

  it('asks for each page over the scheme shoppers used, so it fills the copy they read', () => {
    const pages = marketPagesToWarm(markets, [visit('www.shop.in', '/')])
    expect(new Set(pages.map((p) => p.proto))).toEqual(new Set(['https']))
  })

  it('leaves subfolder markets out until the store’s main domain is known', () => {
    expect(urls(marketPagesToWarm(markets, [visit('us.shop.in', '/')]))).toEqual(['us.shop.in/'])
  })

  it('is nothing for a store with one market, or one nobody opened', () => {
    expect(marketPagesToWarm([markets[0] as StoreMarketRoute], [visit('a', '/')])).toEqual([])
    expect(marketPagesToWarm([], [visit('a', '/')])).toEqual([])
    expect(marketPagesToWarm(markets, [])).toEqual([])
  })

  it('never asks for more than 24 pages', () => {
    const many = Array.from({ length: 40 }, (_, i) => market(`m${i}`, { hostname: `m${i}.in` }))
    expect(marketPagesToWarm(many, [visit('www.shop.in', '/')])).toHaveLength(24)
  })
})

describe('marketPassAt', () => {
  it('waits the delay, and never starts within five minutes of the last pass', () => {
    expect(marketPassAt(1_000, 0, undefined)).toBe(1_000)
    expect(marketPassAt(1_000, 60_000, undefined)).toBe(61_000)
    expect(marketPassAt(61_000, 0, 1_000)).toBe(301_000)
    expect(marketPassAt(900_000, 0, 1_000)).toBe(900_000)
  })
})

describe('warmMarketPages', () => {
  const pages = ['a', 'b', 'c'].map((host) => ({ host, proto: 'https', path: '/' }))
  const setup = (more: { busy?: () => boolean; changed?: () => boolean; takes?: number } = {}) => {
    const log: string[] = []
    let clock = 0
    let open = 0
    const deps = {
      fetchPage: async (p: { host: string }) => {
        expect(++open).toBe(1)
        await Promise.resolve()
        clock += more.takes ?? 800
        log.push(p.host)
        open--
      },
      changed: more.changed ?? (() => false),
      busy: more.busy ?? (() => false),
      rest: async (ms: number) => {
        clock += ms
        log.push(`rest ${ms}`)
      },
      now: () => clock,
    }
    return { deps, log }
  }

  it('loads one page at a time and rests as long as each took', async () => {
    const { deps, log } = setup()
    expect(await warmMarketPages(pages, deps)).toBe(3)
    expect(log).toEqual(['a', 'rest 800', 'b', 'rest 800', 'c', 'rest 800'])
  })

  it('rests at least a quarter second and at most five', async () => {
    const quick = setup({ takes: 10 })
    await warmMarketPages(pages.slice(0, 1), quick.deps)
    expect(quick.log).toEqual(['a', 'rest 250'])
    const slow = setup({ takes: 60_000 })
    await warmMarketPages(pages.slice(0, 1), slow.deps)
    expect(slow.log).toEqual(['a', 'rest 5000'])
  })

  it('waits while shoppers’ renders run, and gives up when they keep coming', async () => {
    let looks = 2
    const eased = setup({ busy: () => looks-- > 0 })
    expect(await warmMarketPages(pages, eased.deps)).toBe(3)
    expect(eased.log.slice(0, 3)).toEqual(['rest 1000', 'rest 1000', 'a'])
    const swamped = setup({ busy: () => true })
    expect(await warmMarketPages(pages, swamped.deps)).toBe(0)
    expect(swamped.log).toHaveLength(30)
  })

  it('stops when the store changes again', async () => {
    const { deps, log } = setup({ changed: () => log.includes('a') })
    expect(await warmMarketPages(pages, deps)).toBe(1)
  })
})
