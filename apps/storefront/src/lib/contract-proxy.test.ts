import { NextRequest } from 'next/server'
import { beforeAll, describe, expect, it, vi } from 'vitest'

// One store and no database.
const SHOP = '00000000-0000-4000-8000-000000000001'
vi.mock('@commerce/db', async (original) => ({
  ...(await original<typeof import('@commerce/db')>()),
  resolveHost: async (_db: unknown, hostname: string) =>
    hostname === 'www.shop.example'
      ? { storeId: SHOP, primaryHostname: 'www.shop.example', redirect: false }
      : null,
}))
vi.mock('./db', () => ({ db: () => ({}) }))

const TOKEN = 'Ab3_-'.padEnd(43, 'x')

type Proxy = typeof import('../proxy').proxy
let proxy: Proxy

beforeAll(async () => {
  vi.stubEnv('NODE_ENV', 'production')
  vi.stubEnv('DATABASE_URL', 'postgres://x:x@127.0.0.1:1/none')
  vi.stubEnv('DATABASE_URL_OWNER', 'postgres://x:x@127.0.0.1:1/none')
  vi.stubEnv('REDIS_URL', 'redis://127.0.0.1:1')
  vi.stubEnv('ACCOUNTS_URL', 'https://accounts.waimers.store')
  vi.stubEnv('SETTINGS_SECRET', 'test-only-production-secret-0123456789')
  ;({ proxy } = await import('../proxy'))
}, 60_000)

const get = (path: string, headers: Record<string, string> = {}) =>
  proxy(
    new NextRequest(`https://www.shop.example${path}`, {
      headers: { host: 'www.shop.example', ...headers },
    }),
  )
const rewrite = (res: Response) =>
  new URL(res.headers.get('x-middleware-rewrite') ?? 'x:/').pathname

describe('proxy: a private contract link', () => {
  it.each(['', '/pdf'])('serves /contract/<token>%s outside the theme', async (rest) => {
    const res = await get(`/contract/${TOKEN}${rest}`, { 'x-store-id': 'forged' })
    expect(rewrite(res)).toBe(`/-k/${SHOP}/${TOKEN}${rest}`)
    expect(res.headers.get('x-middleware-request-x-store-id')).toBe(SHOP)
  })

  it('is not searched, kept, framed, or passed on as a referrer', async () => {
    const res = await get(`/contract/${TOKEN}`)
    expect(res.headers.get('x-robots-tag')).toContain('noindex')
    expect(res.headers.get('cache-control')).toContain('no-store')
    expect(res.headers.get('referrer-policy')).toBe('no-referrer')
    expect(res.headers.get('x-frame-options')).toBe('DENY')
    expect(res.headers.get('content-security-policy')).toContain("frame-ancestors 'none'")
  })

  it('refuses the internal address, so one store cannot open another’s', async () => {
    expect((await get(`/-k/${SHOP}/${TOKEN}`)).status).toBe(404)
  })
})
