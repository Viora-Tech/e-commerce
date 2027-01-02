import { describe, expect, it } from 'vitest'
import { plainKind } from '../plain-html/route'
import { HONO_PREFIX, routeForStore } from '../routing'
import {
  isRustPage,
  isRustPath,
  type RustRouteInput,
  rustPageKind,
  rustPath,
  rustVerdict,
  wantsRust,
} from './route'
import { rustPageKinds, rustServiceUrl } from './state'

const base: RustRouteInput = {
  serviceUrl: 'http://storefront-rs:4600',
  method: 'GET',
  pathname: '/robots.txt',
  searchParams: new URLSearchParams(),
  rsc: false,
  personal: false,
  handedBack: false,
  resting: false,
}

describe('isRustPath (which files Rust answers)', () => {
  it('takes the SEO files, the feeds and Shopify JSON', () => {
    for (const p of [
      '/robots.txt',
      '/sitemap.xml',
      '/sitemap_products_1.xml',
      '/sitemap_collections_1.xml',
      '/sitemap_pages_1.xml',
      '/sitemap_blogs_1.xml',
      '/llms.txt',
      '/products.json',
      '/collections.json',
      '/collections/keyboards/products.json',
      '/products/blue-tee.json',
      '/products/blue-tee.js',
      '/recommendations/products.json',
      '/feeds/products.xml',
      '/feeds/products.csv',
    ]) {
      expect(isRustPath(p), p).toBe(true)
    }
  })

  it('leaves pages and the files Rust has no copy of to Next', () => {
    for (const p of [
      '/',
      '/products/blue-tee',
      '/products/blue-tee.md',
      '/collections/keyboards',
      '/collections/keyboards.json',
      '/collections/a/b/products.json',
      '/products.json/extra',
      '/cart.js',
      '/sitemap_products_2.xml',
      '/feeds/products.json',
      '/robots.txt/',
    ]) {
      expect(isRustPath(p), p).toBe(false)
    }
  })
})

describe('wantsRust (when a request goes to Rust)', () => {
  it('sends a GET or HEAD of a Rust file to Rust', () => {
    expect(wantsRust(base)).toBe(true)
    expect(wantsRust({ ...base, method: 'HEAD', pathname: '/products.json' })).toBe(true)
  })

  it('is off without STOREFRONT_RS_URL', () => {
    expect(wantsRust({ ...base, serviceUrl: null })).toBe(false)
  })

  it('keeps other methods, previews, RSC payloads and hand-backs on Next', () => {
    expect(wantsRust({ ...base, method: 'POST' })).toBe(false)
    expect(wantsRust({ ...base, rsc: true })).toBe(false)
    expect(wantsRust({ ...base, personal: true })).toBe(false)
    expect(wantsRust({ ...base, handedBack: true })).toBe(false)
  })

  it('takes every market: the path comes without its prefix and Rust applies the catalog', () => {
    expect(wantsRust({ ...base, pathname: '/products.json' })).toBe(true)
    expect(wantsRust({ ...base, pathname: '/collections/pulsar/products.json' })).toBe(true)
  })

  it('stays on Next while the breaker rests', () => {
    expect(wantsRust({ ...base, resting: true })).toBe(false)
  })

  it('never takes a section rendering request', () => {
    const searchParams = new URLSearchParams('section_id=header')
    expect(wantsRust({ ...base, pathname: '/products.json', searchParams })).toBe(false)
  })

  it('keeps a page on Next', () => {
    expect(wantsRust({ ...base, pathname: '/products/blue-tee' })).toBe(false)
  })
})

describe('rustPath', () => {
  it('rewrites under the internal Hono prefix, which a visitor cannot ask for', () => {
    expect(rustPath('s1', '/products.json')).toBe(`${HONO_PREFIX}/s1/rs/products.json`)
    expect(routeForStore('s1', rustPath('s1', '/products.json')).kind).toBe('forbidden')
  })
})

describe('rustVerdict (use the answer or fall back)', () => {
  it('uses a 2xx or a redirect Rust drew', () => {
    expect(rustVerdict({ status: 200, render: 'rust' })).toEqual({ use: true })
    expect(rustVerdict({ status: 301, render: 'rust' })).toEqual({ use: true })
    expect(rustVerdict({ status: 429, render: 'rust' })).toEqual({ use: true })
  })

  it('falls back on a 404 without counting a failure', () => {
    expect(rustVerdict({ status: 404, render: 'rust' })).toEqual({
      use: false,
      reason: 'not-found',
      failure: false,
    })
  })

  it('falls back and counts errors, timeouts, 5xx and foreign answers', () => {
    expect(rustVerdict({ error: 'timeout' })).toMatchObject({ use: false, failure: true })
    expect(rustVerdict({ error: 'unreachable' })).toMatchObject({ use: false, failure: true })
    expect(rustVerdict({ status: 500, render: 'rust' })).toMatchObject({
      reason: 'status-500',
      failure: true,
    })
    expect(rustVerdict({ status: 200, render: null })).toMatchObject({
      reason: 'not-rust',
      failure: true,
    })
  })
})

describe('rustServiceUrl (STOREFRONT_RS_URL)', () => {
  it('reads an http(s) URL without trailing slashes', () => {
    expect(rustServiceUrl('http://storefront-rs:4600/')).toBe('http://storefront-rs:4600')
  })

  it('treats unset, blank and bad values as off', () => {
    expect(rustServiceUrl(undefined)).toBeNull()
    expect(rustServiceUrl('  ')).toBeNull()
    expect(rustServiceUrl('not a url')).toBeNull()
    expect(rustServiceUrl('ftp://x')).toBeNull()
  })
})

describe('STOREFRONT_RS_PAGES (pages Rust draws for shoppers)', () => {
  const kinds = rustPageKinds(' Collection, product ,,')

  it('reads the kinds, trimmed and lower-cased; unset is none', () => {
    expect([...kinds]).toEqual(['collection', 'product'])
    expect(rustPageKinds(undefined).size).toBe(0)
    expect(rustPageKinds('').size).toBe(0)
  })

  it('takes only the listed page kinds', () => {
    expect(isRustPage('/collections/glasspads', kinds)).toBe(true)
    expect(isRustPage('/products/claw-aquila-speed', kinds)).toBe(true)
    expect(isRustPage('/', kinds)).toBe(false)
    expect(isRustPage('/collections', kinds)).toBe(false)
    expect(isRustPage('/cart', kinds)).toBe(false)
    expect(isRustPage('/checkout', kinds)).toBe(false)
    expect(isRustPage('/products/claw-aquila-speed', new Set())).toBe(false)
    expect(isRustPage('/products/claw-aquila-speed', undefined)).toBe(false)
  })

  it('names search and cart for Rust only (the plain path draws neither)', () => {
    const own = rustPageKinds('search,cart,home,policy')
    expect(rustPageKind('/search')).toBe('search')
    expect(rustPageKind('/cart')).toBe('cart')
    expect(rustPageKind('/cart/')).toBeNull()
    expect(rustPageKind('/cart.js')).toBeNull()
    expect(rustPageKind('/policies/refund-policy')).toBe('policy')
    expect(plainKind('/search')).toBeNull()
    expect(isRustPage('/search', own)).toBe(true)
    expect(isRustPage('/cart', own)).toBe(true)
    expect(isRustPage('/', own)).toBe(true)
    expect(isRustPage('/policies/refund-policy', own)).toBe(true)
    expect(isRustPage('/search', kinds)).toBe(false)
    expect(wantsRust({ ...base, pathname: '/search', pageKinds: own })).toBe(true)
    // A theme section request is never a page.
    expect(
      wantsRust({
        ...base,
        pathname: '/search',
        searchParams: new URLSearchParams('section_id=x'),
        pageKinds: own,
      }),
    ).toBe(false)
  })

  it('names the Help page for Rust only, and never a rewards page as a theme page', () => {
    const help = rustPageKinds('help')
    expect(rustPageKind('/help')).toBe('help')
    expect(rustPageKind('/help/')).toBeNull()
    expect(rustPageKind('/help/x')).toBeNull()
    expect(plainKind('/help')).toBeNull()
    expect(isRustPage('/help', help)).toBe(true)
    expect(isRustPage('/help', kinds)).toBe(false)
    expect(wantsRust({ ...base, pathname: '/help', pageKinds: help })).toBe(true)
    expect(wantsRust({ ...base, pathname: '/help', method: 'POST', pageKinds: help })).toBe(false)
    // The Loyalty landing page is Next's own route, whatever `page` says.
    expect(rustPageKind('/pages/rewards')).toBeNull()
    expect(isRustPage('/pages/rewards', rustPageKinds('page'))).toBe(false)
  })

  it('names the emailed-link pages and the order lookup, each under its own kind', () => {
    expect(rustPageKind('/cod/abc.123.mac')).toBe('cod')
    expect(rustPageKind('/cod/')).toBeNull()
    expect(rustPageKind('/cod/a/b')).toBeNull()
    expect(rustPageKind('/cod/a/')).toBeNull()
    expect(rustPageKind('/newsletter/confirm/t.s')).toBe('newsletter')
    expect(rustPageKind('/newsletter/confirm')).toBeNull()
    expect(rustPageKind('/unsubscribe/a.b.c')).toBe('unsubscribe')
    expect(rustPageKind('/reviews/unsubscribe')).toBe('review-emails')
    expect(rustPageKind('/reviews/unsubscribe/')).toBeNull()
    expect(rustPageKind('/track-order')).toBe('track')
    expect(rustPageKind('/track-order/')).toBeNull()
    const cod = rustPageKinds('cod')
    expect(isRustPage('/cod/x', cod)).toBe(true)
    expect(isRustPage('/unsubscribe/x', cod)).toBe(false)
    expect(isRustPage('/cod/x', kinds)).toBe(false)
    // Opening a link never posts: the buttons' plain POSTs stay on Next's theme-actions route.
    expect(wantsRust({ ...base, pathname: '/cod/x', method: 'POST', pageKinds: cod })).toBe(false)
    expect(wantsRust({ ...base, pathname: '/cod/x', pageKinds: cod })).toBe(true)
  })

  it('names the account Orders page for Rust only, by its exact path', () => {
    const account = rustPageKinds('account')
    expect(isRustPage('/account', account)).toBe(true)
    expect(isRustPage('/account/', account)).toBe(false)
    expect(isRustPage('/account/orders', account)).toBe(false)
    expect(isRustPage('/account/orders/1042', account)).toBe(false)
    expect(isRustPage('/account/addresses', account)).toBe(false)
    expect(isRustPage('/account/login', account)).toBe(false)
    expect(isRustPage('/account', kinds)).toBe(false)
    expect(isRustPage('/account', rustPageKinds('page,collection,product'))).toBe(false)
    expect(plainKind('/account')).toBeNull()
    const page = { ...base, pathname: '/account', pageKinds: account }
    expect(wantsRust(page)).toBe(true)
    expect(wantsRust({ ...page, searchParams: new URLSearchParams('tab=completed') })).toBe(true)
    expect(wantsRust({ ...page, method: 'POST' })).toBe(false)
    expect(wantsRust({ ...page, rsc: true })).toBe(false)
    expect(wantsRust({ ...page, handedBack: true })).toBe(false)
    expect(wantsRust({ ...page, pathname: '/account/orders' })).toBe(false)
  })

  it('names a draft invoice link for Rust by its one token segment', () => {
    const invoices = rustPageKinds('invoice')
    expect(rustPageKind('/checkout/invoice/o1.1700000000000.mac')).toBe('invoice')
    expect(isRustPage('/checkout/invoice/o1.1700000000000.mac', invoices)).toBe(true)
    expect(isRustPage('/checkout/invoice/', invoices)).toBe(false)
    expect(isRustPage('/checkout/invoice/a/b', invoices)).toBe(false)
    expect(isRustPage('/checkout/invoice/o1.1.mac', kinds)).toBe(false)
    expect(isRustPage('/checkout/balance/o1.1.mac', invoices)).toBe(false)
    expect(plainKind('/checkout/invoice/o1.1.mac')).toBeNull()
  })

  it('names a balance link for Rust by its one token segment', () => {
    const balances = rustPageKinds('balance')
    expect(rustPageKind('/checkout/balance/o1.1700000000000.mac')).toBe('balance')
    expect(isRustPage('/checkout/balance/o1.1700000000000.mac', balances)).toBe(true)
    expect(isRustPage('/checkout/balance/', balances)).toBe(false)
    expect(isRustPage('/checkout/balance/a/b', balances)).toBe(false)
    expect(isRustPage('/checkout/invoice/o1.1.mac', balances)).toBe(false)
    expect(plainKind('/checkout/balance/o1.1.mac')).toBeNull()
  })

  it('names the order confirmation page for Rust only by a placed order number', () => {
    const thanks = rustPageKinds('thank-you')
    expect(rustPageKind('/checkout/thank-you/2441')).toBe('thank-you')
    expect(isRustPage('/checkout/thank-you/2441', thanks)).toBe(true)
    expect(isRustPage('/checkout/thank-you/D57', thanks)).toBe(false)
    expect(isRustPage('/checkout/thank-you/-57', thanks)).toBe(false)
    expect(isRustPage('/checkout/thank-you/0', thanks)).toBe(false)
    expect(isRustPage('/checkout/thank-you/1234567890', thanks)).toBe(false)
    expect(isRustPage('/checkout/thank-you/2441/x', thanks)).toBe(false)
    expect(isRustPage('/checkout/pay/2441', thanks)).toBe(false)
    expect(isRustPage('/checkout', thanks)).toBe(false)
    expect(isRustPage('/checkout/thank-you/2441', kinds)).toBe(false)
    expect(plainKind('/checkout/thank-you/2441')).toBeNull()
    const page = { ...base, pathname: '/checkout/thank-you/2441', pageKinds: thanks }
    expect(wantsRust(page)).toBe(true)
    expect(wantsRust({ ...page, method: 'POST' })).toBe(false)
    expect(wantsRust({ ...page, handedBack: true })).toBe(false)
  })

  it('names the account Store credit page for Rust only, by its exact path', () => {
    const credit = rustPageKinds('account-store-credit')
    expect(rustPageKind('/account/store-credit')).toBe('account-store-credit')
    expect(isRustPage('/account/store-credit', credit)).toBe(true)
    expect(isRustPage('/account/store-credit/', credit)).toBe(false)
    expect(isRustPage('/account', credit)).toBe(false)
    expect(isRustPage('/account/store-credit', rustPageKinds('account'))).toBe(false)
    expect(plainKind('/account/store-credit')).toBeNull()
    const page = { ...base, pathname: '/account/store-credit', pageKinds: credit }
    expect(wantsRust(page)).toBe(true)
    expect(wantsRust({ ...page, searchParams: new URLSearchParams('show=20') })).toBe(true)
    expect(wantsRust({ ...page, method: 'POST' })).toBe(false)
    expect(wantsRust({ ...page, rsc: true })).toBe(false)
  })

  it('names the account Addresses page for Rust only, by its exact path', () => {
    const book = rustPageKinds('account-addresses')
    expect(rustPageKind('/account/addresses')).toBe('account-addresses')
    expect(isRustPage('/account/addresses', book)).toBe(true)
    expect(isRustPage('/account/addresses/', book)).toBe(false)
    expect(isRustPage('/account/addresses', rustPageKinds('account'))).toBe(false)
    expect(plainKind('/account/addresses')).toBeNull()
    const page = { ...base, pathname: '/account/addresses', pageKinds: book }
    expect(wantsRust(page)).toBe(true)
    expect(wantsRust({ ...page, searchParams: new URLSearchParams('edit=new') })).toBe(true)
    expect(wantsRust({ ...page, method: 'POST' })).toBe(false)
  })

  it('names the account Points page for Rust only, by its exact path', () => {
    const points = rustPageKinds('account-points')
    expect(rustPageKind('/account/points')).toBe('account-points')
    expect(isRustPage('/account/points', points)).toBe(true)
    expect(isRustPage('/account/points/', points)).toBe(false)
    expect(isRustPage('/account/points', rustPageKinds('account'))).toBe(false)
    expect(plainKind('/account/points')).toBeNull()
    const page = { ...base, pathname: '/account/points', pageKinds: points }
    expect(wantsRust(page)).toBe(true)
    expect(wantsRust({ ...page, searchParams: new URLSearchParams('show=20') })).toBe(true)
    expect(wantsRust({ ...page, method: 'POST' })).toBe(false)
  })

  it('names the account "Your data" page for Rust only, by its exact path', () => {
    const data = rustPageKinds('account-privacy')
    expect(rustPageKind('/account/privacy')).toBe('account-privacy')
    expect(isRustPage('/account/privacy', data)).toBe(true)
    expect(isRustPage('/account/privacy/x', data)).toBe(false)
    expect(isRustPage('/account/privacy', rustPageKinds('account-profile'))).toBe(false)
    const page = { ...base, pathname: '/account/privacy', pageKinds: data }
    expect(wantsRust(page)).toBe(true)
    expect(wantsRust({ ...page, method: 'POST' })).toBe(false)
  })

  it('names the account Profile page for Rust only, by its exact path', () => {
    const profile = rustPageKinds('account-profile')
    expect(rustPageKind('/account/profile')).toBe('account-profile')
    expect(isRustPage('/account/profile', profile)).toBe(true)
    expect(isRustPage('/account/profile/', profile)).toBe(false)
    expect(isRustPage('/account/profile', rustPageKinds('account'))).toBe(false)
    expect(plainKind('/account/profile')).toBeNull()
    const page = { ...base, pathname: '/account/profile', pageKinds: profile }
    expect(wantsRust(page)).toBe(true)
    expect(wantsRust({ ...page, method: 'POST' })).toBe(false)
  })

  it('names the account order page for Rust only by an order number, nothing after it', () => {
    const order = rustPageKinds('account-order')
    expect(rustPageKind('/account/orders/1042')).toBe('account-order')
    expect(isRustPage('/account/orders/1042', order)).toBe(true)
    expect(isRustPage('/account/orders/1042/', order)).toBe(false)
    expect(isRustPage('/account/orders/0012', order)).toBe(false)
    expect(isRustPage('/account/orders/1234567890', order)).toBe(false)
    expect(isRustPage('/account/orders/1042/return', order)).toBe(false)
    expect(isRustPage('/account/orders/1042/requests/7', order)).toBe(false)
    const forms = rustPageKinds('account-return')
    expect(rustPageKind('/account/orders/1042/return')).toBe('account-return')
    expect(isRustPage('/account/orders/1042/return', forms)).toBe(true)
    expect(isRustPage('/account/orders/1042/return/', forms)).toBe(false)
    expect(isRustPage('/account/orders/0012/return', forms)).toBe(false)
    expect(isRustPage('/account/orders/1042/exchange', forms)).toBe(false)
    const swaps = rustPageKinds('account-exchange')
    expect(rustPageKind('/account/orders/1042/exchange')).toBe('account-exchange')
    expect(isRustPage('/account/orders/1042/exchange', swaps)).toBe(true)
    expect(isRustPage('/account/orders/1042/return', swaps)).toBe(false)
    expect(isRustPage('/account/orders/1042/exchange/', swaps)).toBe(false)
    const claims = rustPageKinds('account-warranty')
    expect(rustPageKind('/account/orders/1042/warranty')).toBe('account-warranty')
    expect(isRustPage('/account/orders/1042/warranty', claims)).toBe(true)
    expect(isRustPage('/account/orders/1042/warranty', swaps)).toBe(false)
    const requests = rustPageKinds('account-request')
    expect(rustPageKind('/account/orders/1042/requests/1007')).toBe('account-request')
    expect(isRustPage('/account/orders/1042/requests/1007', requests)).toBe(true)
    expect(isRustPage('/account/orders/1042/requests/1007', claims)).toBe(false)
    expect(isRustPage('/account/orders/1042/requests/1007/', requests)).toBe(false)
    expect(isRustPage('/account/orders/1042/requests/01', requests)).toBe(false)
    expect(isRustPage('/account/orders/1042/requests', requests)).toBe(false)
    expect(isRustPage('/account/orders/1042', forms)).toBe(false)
    expect(isRustPage('/account/orders', order)).toBe(false)
    expect(isRustPage('/account', order)).toBe(false)
    expect(isRustPage('/account/orders/1042', rustPageKinds('account'))).toBe(false)
    expect(plainKind('/account/orders/1042')).toBeNull()
    const page = { ...base, pathname: '/account/orders/1042', pageKinds: order }
    expect(wantsRust(page)).toBe(true)
    expect(wantsRust({ ...page, searchParams: new URLSearchParams('reorder=none') })).toBe(true)
    expect(wantsRust({ ...page, method: 'POST' })).toBe(false)
    expect(wantsRust({ ...page, rsc: true })).toBe(false)
    expect(wantsRust({ ...page, handedBack: true })).toBe(false)
  })

  it('sends listed pages to Rust, in a subfolder market too, never a preview or a client navigation', () => {
    const page = { ...base, pathname: '/collections/glasspads', pageKinds: kinds }
    expect(wantsRust(page)).toBe(true)
    expect(wantsRust({ ...page, marketPrefix: '/en-us' })).toBe(true)
    expect(wantsRust({ ...page, personal: true })).toBe(false)
    expect(wantsRust({ ...page, rsc: true })).toBe(false)
    expect(wantsRust({ ...page, handedBack: true })).toBe(false)
    expect(wantsRust({ ...page, resting: true })).toBe(false)
    expect(wantsRust({ ...page, method: 'POST' })).toBe(false)
    expect(wantsRust({ ...page, pageKinds: new Set() })).toBe(false)
  })
})

describe('rustVerdict skip reasons', () => {
  it("names Rust's skip reason on a 404, cleaned", () => {
    expect(rustVerdict({ status: 404, render: null, skip: 'own:MainCollection' })).toEqual({
      use: false,
      reason: 'skip:own:MainCollection',
      failure: false,
    })
    expect(rustVerdict({ status: 404, render: null, skip: 'a b<c>' })).toMatchObject({
      reason: 'skip:abc',
    })
    expect(rustVerdict({ status: 404, render: null, skip: null })).toMatchObject({
      reason: 'not-found',
    })
  })
})
