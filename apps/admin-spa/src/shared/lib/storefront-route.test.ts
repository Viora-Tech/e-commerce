import { describe, expect, it } from 'vitest'
import { pathForRoute, routeForPath, samePage } from './storefront-route'

describe('routeForPath', () => {
  it('maps each store page to its template and resource', () => {
    expect(routeForPath('/')).toEqual({ template: 'home', suffix: '', handle: null })
    expect(routeForPath('/products/unius-mouse')).toEqual({
      template: 'product',
      suffix: '',
      handle: 'unius-mouse',
    })
    expect(routeForPath('/collections/mice/')).toMatchObject({
      template: 'collection',
      handle: 'mice',
    })
    expect(routeForPath('/pages/about')).toMatchObject({ template: 'page', handle: 'about' })
    expect(routeForPath('/blogs/news')).toMatchObject({ template: 'blog', handle: 'news' })
    expect(routeForPath('/blogs/news/launch')).toEqual({
      template: 'article',
      suffix: '',
      handle: 'launch',
      blog: 'news',
    })
    expect(routeForPath('/cart')).toMatchObject({ template: 'cart', handle: null })
    expect(routeForPath('/search?q=mouse')).toMatchObject({ template: 'search' })
  })

  it('reads an alternate from ?view= and decodes handles', () => {
    expect(routeForPath('/products/a%20b?view=preorder')).toEqual({
      template: 'product',
      suffix: 'preorder',
      handle: 'a b',
    })
  })

  it('skips a market prefix', () => {
    expect(routeForPath('/ae/products/x')).toMatchObject({ template: 'product', handle: 'x' })
    expect(routeForPath('/en-us')).toMatchObject({ template: 'home' })
  })

  it('returns null for pages that are no template or refuse framing', () => {
    expect(routeForPath('/checkout')).toBeNull()
    expect(routeForPath('/account/login')).toBeNull()
    expect(routeForPath('/policies/refund-policy')).toBeNull()
    expect(routeForPath('/collections')).toBeNull()
    expect(routeForPath('/products/%E0%A4%A')).toBeNull()
  })
})

describe('pathForRoute', () => {
  it('builds the page address for a template', () => {
    expect(pathForRoute('home', '', null)).toBe('/')
    expect(pathForRoute('product', '', 'a b')).toBe('/products/a%20b')
    expect(pathForRoute('product', 'preorder', 'x')).toBe('/products/x?view=preorder')
    expect(pathForRoute('collection', '', 'mice')).toBe('/collections/mice')
    expect(pathForRoute('article', '', 'launch', 'news')).toBe('/blogs/news/launch')
    expect(pathForRoute('cart', 'alt', null)).toBe('/cart?view=alt')
  })

  it('is null until the resource is known, and for account pages', () => {
    expect(pathForRoute('product', '', null)).toBeNull()
    expect(pathForRoute('article', '', 'launch')).toBeNull()
    expect(pathForRoute('account', '', null)).toBeNull()
    expect(pathForRoute('login', '', null)).toBeNull()
  })

  it('round-trips with routeForPath', () => {
    for (const path of ['/', '/products/x?view=a', '/pages/about', '/blogs/b/p', '/cart']) {
      const r = routeForPath(path)
      expect(r && pathForRoute(r.template, r.suffix, r.handle, r.blog)).toBe(path)
    }
  })
})

describe('samePage', () => {
  it('ignores a trailing slash and param order', () => {
    expect(samePage('/products/x/', '/products/x')).toBe(true)
    expect(samePage('/search?a=1&q=2', '/search?q=2&a=1')).toBe(true)
    expect(samePage('/products/x', '/products/y')).toBe(false)
  })
})
