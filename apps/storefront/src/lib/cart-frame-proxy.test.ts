import { NextRequest } from 'next/server'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { CART_FRAME_PATH } from './cart-frame'
import { CHAT_FRAME_PATH } from './inbox-frame'

// The frames a page with no React opens (`lib/cart-frame.ts`, `lib/inbox-frame.ts`) on a store
// with every other renderer switched on: plain HTML, the Hono product page and Rust pages. On
// 31 Dec 2026 `/cart/drawer-frame` answered the theme's 404 on live, which this pins down: the
// frame path reaches its own segment whatever else the store runs, and the segment itself is
// never reachable from outside.
const STORE = '00000000-0000-4000-8000-000000000001'
vi.mock('@commerce/db', async (original) => ({
  ...(await original<typeof import('@commerce/db')>()),
  resolveHost: async (_db: unknown, hostname: string) =>
    hostname === 'shop.example'
      ? { storeId: STORE, primaryHostname: 'shop.example', redirect: false }
      : null,
  storeMarkets: async () => [],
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
    plainHtml: true,
    honoProduct: true,
    productFeed: false,
    bannerRegions: 'consent_required',
    bannerVersion: 1,
  }),
}))

type Proxy = typeof import('../proxy').proxy
let proxy: Proxy

beforeAll(async () => {
  vi.stubEnv('NODE_ENV', 'production')
  vi.stubEnv('DATABASE_URL', 'postgres://x:x@127.0.0.1:1/none')
  vi.stubEnv('DATABASE_URL_OWNER', 'postgres://x:x@127.0.0.1:1/none')
  vi.stubEnv('REDIS_URL', 'redis://127.0.0.1:1')
  vi.stubEnv('ACCOUNTS_URL', 'https://accounts.waimers.store')
  vi.stubEnv('SETTINGS_SECRET', 'test-only-production-secret-0123456789')
  vi.stubEnv('STOREFRONT_RS_URL', 'http://127.0.0.1:1')
  vi.stubEnv('STOREFRONT_RS_PAGES', 'home,product,collection,collections,page,policy')
  vi.stubEnv('STOREFRONT_HONO_URL', 'http://127.0.0.1:1')
  ;({ proxy } = await import('../proxy'))
}, 60_000)

const get = (path: string) =>
  proxy(new NextRequest(`https://shop.example${path}`, { headers: { host: 'shop.example' } }))

const rewrite = (res: Response) =>
  new URL(res.headers.get('x-middleware-rewrite') ?? 'x:/').pathname

describe('proxy: the cart and chat frames', () => {
  it('sends the Cart drawer frame to its own segment, not the store pages', async () => {
    const res = await get(CART_FRAME_PATH)
    expect(res.status).toBe(200)
    expect(rewrite(res)).toBe(`/-d/${STORE}`)
  }, 60_000)

  it('sends the Inbox chat frame to its own segment', async () => {
    expect(rewrite(await get(CHAT_FRAME_PATH))).toBe(`/-c/${STORE}`)
  }, 60_000)

  it('still sends a collection page to Rust beside it', async () => {
    expect(rewrite(await get('/collections/glass-mousepads'))).toBe(
      `/-x/${STORE}/rs/collections/glass-mousepads`,
    )
  }, 60_000)

  it('refuses both segments by their internal path', async () => {
    for (const path of [`/-d/${STORE}`, '/-d/x', `/-c/${STORE}`]) {
      const res = await get(path)
      expect(res.status).toBe(404)
      expect(res.headers.get('x-middleware-rewrite')).toBeNull()
    }
  }, 60_000)
})
