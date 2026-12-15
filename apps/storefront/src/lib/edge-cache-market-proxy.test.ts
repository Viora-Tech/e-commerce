import { NextRequest } from 'next/server'
import { beforeAll, describe, expect, it, vi } from 'vitest'

/*
 * Which market pages a shared cache may keep, through the real proxy. A CDN keys by URL alone, so
 * a page whose market came from the `wc_market` cookie must stay private. A page under a market's
 * prefix stays private too, because the page's own scripts need that cookie: the reasons, and what
 * has to change first, are in docs/handoff/changes/2026-12-15-market-pages-edge-cache.md.
 */
const STORE = '00000000-0000-4000-8000-000000000001'
const { MARKETS } = vi.hoisted(() => {
  const market = (id: string, currency: string, countries: string[], more = {}) => ({
    id,
    handle: id,
    isPrimary: false,
    enabled: true,
    currency,
    locale: 'en',
    locales: [],
    subfolder: null,
    hostname: null,
    countries,
    ...more,
  })
  return {
    MARKETS: [
      market('india', 'INR', ['IN'], { isPrimary: true }),
      market('gulf', 'AED', ['AE', 'SA'], { subfolder: 'ae' }),
      market('australia', 'AUD', ['AU'], { hostname: 'shop.au' }),
      // No address of its own: only the cookie opens it, on the plain URL.
      market('nz', 'NZD', ['NZ']),
    ],
  }
})
vi.mock('@commerce/db', async (original) => ({
  ...(await original<typeof import('@commerce/db')>()),
  resolveHost: async (_db: unknown, hostname: string) =>
    hostname === 'shop.example' || hostname === 'shop.au'
      ? { storeId: STORE, primaryHostname: 'shop.example', redirect: false }
      : null,
  storeMarkets: async () => MARKETS,
}))
vi.mock('./db', () => ({ db: () => ({}) }))
vi.mock('./redirects', () => ({ redirectFor: async () => null }))
vi.mock('./storefront-gate', async (original) => ({
  ...(await original<typeof import('./storefront-gate')>()),
  storefrontLock: async () => ({
    enabled: false,
    password: '',
    search: true,
    ai: true,
    plainHtml: false,
    honoProduct: false,
    productFeed: false,
    bannerRegions: 'consent_required',
    bannerVersion: 1,
  }),
}))

let proxy: typeof import('../proxy').proxy

beforeAll(async () => {
  vi.stubEnv('NODE_ENV', 'production')
  vi.stubEnv('DATABASE_URL', 'postgres://x:x@127.0.0.1:1/none')
  vi.stubEnv('DATABASE_URL_OWNER', 'postgres://x:x@127.0.0.1:1/none')
  vi.stubEnv('REDIS_URL', 'redis://127.0.0.1:1')
  vi.stubEnv('ACCOUNTS_URL', 'https://accounts.waimers.store')
  vi.stubEnv('SETTINGS_SECRET', 'test-only-production-secret-0123456789')
  ;({ proxy } = await import('../proxy'))
}, 60_000)

const open = (path: string, saved?: string, host = 'shop.example') =>
  proxy(
    new NextRequest(`https://${host}${path}`, {
      headers: {
        host,
        'sec-fetch-dest': path.startsWith('/theme-actions') ? 'empty' : 'document',
        ...(saved ? { cookie: `wc_market=${saved}` } : {}),
      },
    }),
  )

const marketOf = (res: Response) => res.headers.get('x-middleware-request-x-market-id')
const countryOf = (res: Response) => res.headers.get('x-middleware-request-x-market-country')
const isShared = (res: Response) => /s-maxage/.test(res.headers.get('cache-control') ?? '')

describe('proxy: market pages and the shared cache', () => {
  it('shares a plain page without cookies, and a market domain’s', async () => {
    const plain = await open('/products/tee')
    expect([marketOf(plain), isShared(plain)]).toEqual(['india', true])
    const domain = await open('/products/tee', undefined, 'shop.au')
    expect([marketOf(domain), isShared(domain)]).toEqual(['australia', true])
  }, 60_000)

  it('never shares a plain URL whose market came from the cookie', async () => {
    const drawn = await open('/products/tee', 'NZ')
    expect([marketOf(drawn), isShared(drawn)]).toEqual(['nz', false])
    const moved = await open('/products/tee', 'AE')
    expect(moved.status).toBe(302)
    expect(moved.headers.get('location')).toBe('https://shop.example/ae/products/tee')
    expect(moved.headers.get('cache-control')).toBe('private, no-store')
  }, 60_000)

  it('keeps a prefixed page private: its first view saves the market', async () => {
    const first = await open('/ae/products/tee')
    expect([marketOf(first), isShared(first)]).toEqual(['gulf', false])
    expect(first.headers.get('set-cookie')).toContain('wc_market=AE')
    expect(isShared(await open('/ae/products/tee', 'AE'))).toBe(false)
  }, 60_000)

  it('draws the saved country on a prefixed page of a market with several', async () => {
    expect(countryOf(await open('/ae/products/tee', 'AE'))).toBe('AE')
    expect(countryOf(await open('/ae/products/tee', 'SA'))).toBe('SA')
  }, 60_000)

  it('the theme’s own requests carry no prefix: only the cookie keeps them in the market', async () => {
    const section = '/theme-actions/section?path=/products/tee&section_id=related'
    expect(marketOf(await open(section, 'AE'))).toBe('gulf')
    expect(marketOf(await open(section))).toBe('india')
  }, 60_000)
})
