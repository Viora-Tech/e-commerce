import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  EDGE_BYPASS_COOKIES,
  type EdgeCacheInput,
  edgeCacheControl,
  isPersonalCookie,
  NEUTRAL_COOKIES,
} from './edge-cache'

const base: EdgeCacheInput = {
  method: 'GET',
  pathname: '/',
  cookieNames: [],
  rsc: false,
  personal: false,
  ttlSeconds: 30,
}

const shared = (patch: Partial<EdgeCacheInput>) => edgeCacheControl({ ...base, ...patch })

describe('edgeCacheControl', () => {
  it('caps the stale window at an hour for a long TTL', () => {
    expect(shared({ ttlSeconds: 600 })).toBe(
      'public, max-age=0, s-maxage=600, stale-while-revalidate=3600',
    )
  })

  it("leaves Shopify's JSON to its own cache header", () => {
    expect(shared({ pathname: '/products/mouse.json' })).toBeNull()
    expect(shared({ pathname: '/products/mouse.js' })).toBeNull()
  })

  it('lets a CDN keep catalogue pages for visitors without our cookies', () => {
    const header = 'public, max-age=0, s-maxage=30, stale-while-revalidate=300'
    for (const pathname of [
      '/',
      '/products/mouse',
      '/collections',
      '/collections/mice',
      '/pages/about',
      '/blogs/news',
      '/blogs/news/launch',
      '/policies/refund-policy',
      '/search',
    ]) {
      expect(shared({ pathname }), pathname).toBe(header)
    }
    expect(shared({ method: 'HEAD' })).toBe(header)
    expect(shared({ cookieNames: ['_ga', '_fbp'] })).toBe(header)
  })

  it('keeps personal and transactional pages private', () => {
    for (const pathname of [
      '/cart',
      '/checkout',
      '/checkout/pay/1001',
      '/account',
      '/account/login',
      '/theme-actions/cart-add',
      '/api/search/suggest',
      '/products/mouse/extra',
    ]) {
      expect(shared({ pathname }), pathname).toBeNull()
    }
  })

  it('never shares a page for a visitor with a cart, an account or saved choices', () => {
    for (const name of EDGE_BYPASS_COOKIES) {
      expect(shared({ cookieNames: ['_ga', 'wc_vid', name] }), name).toBeNull()
    }
  })

  it('shares the page with a returning visitor who has only analytics and attribution cookies', () => {
    // What the first page's visit beacon leaves behind (17 Dec 2026: these made every later page
    // skip Cloudflare's cache).
    const header = 'public, max-age=0, s-maxage=600, stale-while-revalidate=3600'
    const returning = ['wc_vid', 'wc_ses', 'wc_attr', '_ga', '_fbp']
    expect(shared({ cookieNames: returning, ttlSeconds: 600 })).toBe(header)
    expect(
      shared({ cookieNames: [...NEUTRAL_COOKIES], pathname: '/products/mouse' }),
    ).not.toBeNull()
  })

  it('keeps a visitor in a running test private', () => {
    expect(shared({ cookieNames: ['wc_vid', 'wc_ab'] })).toBeNull()
  })

  it('never shares a navigation payload, a preview or a post', () => {
    expect(shared({ rsc: true })).toBeNull()
    expect(shared({ personal: true })).toBeNull()
    expect(shared({ method: 'POST' })).toBeNull()
  })

  it('is off with a TTL of 0', () => {
    expect(shared({ ttlSeconds: 0 })).toBeNull()
  })
})

describe('isPersonalCookie', () => {
  it('knows our cookies from everyone else’s', () => {
    expect(isPersonalCookie('wc_vid')).toBe(false)
    expect(isPersonalCookie('wc_ab')).toBe(true)
    expect(isPersonalCookie('theme')).toBe(true)
    // A new cookie of ours stays private until it is sorted into a list.
    expect(isPersonalCookie('wc_something_new')).toBe(true)
    expect(isPersonalCookie('_ga')).toBe(false)
    // The affiliate referral never changes what a page shows.
    expect(isPersonalCookie('wc_ref')).toBe(false)
  })
})

/** `wc_` names the storefront keeps in sessionStorage or localStorage, not in cookies. */
const STORAGE_KEYS = new Set([
  'wc_banner_shown',
  'wc_consent_region',
  'wc_ref_pending',
  'wc_gad_click',
])

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return sourceFiles(path)
    return /\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : []
  })
}

describe('cookie lists', () => {
  it('sorts every wc_ cookie the storefront uses into the bypass or the neutral list', () => {
    const sorted = new Set<string>([...EDGE_BYPASS_COOKIES, ...NEUTRAL_COOKIES, ...STORAGE_KEYS])
    const found = new Set<string>()
    for (const file of sourceFiles(join(__dirname, '..'))) {
      for (const m of readFileSync(file, 'utf8').matchAll(/['"`](wc_[a-z0-9_]+)['"`]/g)) {
        if (m[1]) found.add(m[1])
      }
    }
    const unsorted = [...found].filter((name) => !sorted.has(name))
    // A new cookie: add it to EDGE_BYPASS_COOKIES (and Cloudflare's rule) when its value changes
    // what a page draws, else to NEUTRAL_COOKIES.
    expect(unsorted).toEqual([])
    expect(found.size).toBeGreaterThan(20)
  })

  it('never lists a cookie twice', () => {
    const both = EDGE_BYPASS_COOKIES.filter((n) =>
      (NEUTRAL_COOKIES as readonly string[]).includes(n),
    )
    expect(both).toEqual([])
  })
})
