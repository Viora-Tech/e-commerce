import { describe, expect, it } from 'vitest'
import { PLAIN_PREFIX, routeForStore } from '../routing'
import { islandScript } from './islands'
import {
  PLAIN_OPT_OUT_COOKIE,
  type PlainRouteInput,
  plainArticleHandles,
  plainBlogHandle,
  plainCollectionHandle,
  plainKind,
  plainPageHandle,
  plainPath,
  plainPolicyType,
  plainProductHandle,
  plainSkipNonce,
  plainSkipToken,
  wantsPlainHtml,
} from './route'

const base: PlainRouteInput = {
  enabled: true,
  killed: false,
  method: 'GET',
  pathname: '/',
  rsc: false,
  personal: false,
  marketPrefix: '',
  cookie: () => undefined,
  handedBack: false,
}

describe('plainKind', () => {
  it('draws the home page and theme pages', () => {
    expect(plainKind('/')).toBe('home')
    expect(plainKind('/pages/about')).toBe('page')
    expect(plainKind('/pages/about/')).toBe('page')
  })

  it("draws a blog's list of posts", () => {
    expect(plainKind('/blogs/notes')).toBe('blog')
    expect(plainKind('/blogs/notes/')).toBe('blog')
    expect(plainBlogHandle('/blogs/caf%C3%A9')).toBe('café')
    expect(plainBlogHandle('/blogs/%E0%A4')).toBe('%E0%A4')
    expect(plainBlogHandle('/pages/x')).toBeNull()
  })

  it('draws a blog post', () => {
    expect(plainKind('/blogs/notes/a-post')).toBe('article')
    expect(plainKind('/blogs/notes/a-post/')).toBe('article')
    expect(plainArticleHandles('/blogs/caf%C3%A9/a%20b')).toEqual(['café', 'a b'])
    expect(plainArticleHandles('/blogs/notes')).toBeNull()
  })

  it("draws a collection's listing", () => {
    expect(plainKind('/collections/mice')).toBe('collection')
    expect(plainKind('/collections/mice/')).toBe('collection')
    expect(plainKind('/collections/mice.json')).toBeNull()
    expect(plainKind('/collections')).toBe('collections')
    expect(plainKind('/collections/')).toBe('collections')
    expect(plainCollectionHandle('/collections/glass%20pads')).toBe('glass%20pads')
    expect(plainCollectionHandle('/blogs/x')).toBeNull()
  })

  it('leaves everything else to the React pages', () => {
    for (const path of [
      '/products/x/y',
      '/products/x.json',
      '/products/x.js',
      '/collections/mice/products/x',
      '/cart',
      '/checkout',
      '/account',
      '/search',
      '/pages/wishlist',
      '/pages/rewards',
      '/pages/Rewards',
      '/help',
      '/pages/a/b',
      '/blogs/notes/a/b',
      '/blogs/notes/a-post.atom',
      '/blogs/notes.atom',
    ]) {
      expect(plainKind(path)).toBeNull()
    }
  })

  it('decodes the page handle, and keeps one that is not valid percent-encoding', () => {
    expect(plainPageHandle('/pages/hall%2Dof-fame')).toBe('hall-of-fame')
    expect(plainPageHandle('/pages/%E0%A4')).toBe('%E0%A4')
    expect(plainPageHandle('/')).toBeNull()
  })
})

describe('policy pages', () => {
  it('knows the five policy paths', () => {
    expect(plainKind('/policies/refund-policy')).toBe('policy')
    expect(plainKind('/policies/contact-information/')).toBe('policy')
    expect(plainKind('/policies/other')).toBeNull()
    expect(plainPolicyType('/policies/privacy-policy')).toBe('privacy-policy')
    expect(plainPolicyType('/pages/privacy-policy')).toBeNull()
  })

  it('go plain only with the newer kinds switched on', () => {
    const policy = { ...base, pathname: '/policies/shipping-policy' }
    expect(wantsPlainHtml(policy)).toBe(false)
    expect(wantsPlainHtml({ ...policy, moreKinds: true })).toBe(true)
    expect(wantsPlainHtml({ ...base, moreKinds: false })).toBe(true)
  })
})

describe('product pages', () => {
  it('knows a product page, not its JSON, JS or feed copies', () => {
    expect(plainKind('/products/glide-pad')).toBe('product')
    expect(plainKind('/products/glide-pad/')).toBe('product')
    expect(plainKind('/products/glide-pad.md')).toBeNull()
    expect(plainKind('/products/glide-pad.oembed')).toBeNull()
    expect(plainProductHandle('/products/glide%2Dpad')).toBe('glide-pad')
    expect(plainProductHandle('/pages/x')).toBeNull()
  })

  it('go plain only with the newer kinds switched on', () => {
    const product = { ...base, pathname: '/products/glide-pad' }
    expect(wantsPlainHtml(product)).toBe(false)
    expect(wantsPlainHtml({ ...product, moreKinds: true })).toBe(true)
  })
})

describe('wantsPlainHtml', () => {
  it('takes a plain page view when the store switched it on', () => {
    expect(wantsPlainHtml(base)).toBe(true)
    expect(wantsPlainHtml({ ...base, method: 'HEAD', pathname: '/pages/faq' })).toBe(true)
  })

  it('is off by default, behind the kill switch, and for an opted-out browser', () => {
    expect(wantsPlainHtml({ ...base, enabled: false })).toBe(false)
    expect(wantsPlainHtml({ ...base, killed: true })).toBe(false)
    expect(
      wantsPlainHtml({ ...base, cookie: (n) => (n === PLAIN_OPT_OUT_COOKIE ? 'off' : undefined) }),
    ).toBe(false)
  })

  it('never takes a navigation payload, a personal page, a market folder or a hand-back', () => {
    expect(wantsPlainHtml({ ...base, rsc: true })).toBe(false)
    expect(wantsPlainHtml({ ...base, personal: true })).toBe(false)
    expect(wantsPlainHtml({ ...base, marketPrefix: '/ae' })).toBe(false)
    expect(wantsPlainHtml({ ...base, handedBack: true })).toBe(false)
    expect(wantsPlainHtml({ ...base, method: 'POST' })).toBe(false)
    expect(wantsPlainHtml({ ...base, pathname: '/products/x' })).toBe(false)
  })

  it('rewrites under the internal prefix, which shoppers cannot reach', () => {
    expect(plainPath('s1', '/')).toBe(`${PLAIN_PREFIX}/s1`)
    expect(plainPath('s1', '/pages/faq')).toBe(`${PLAIN_PREFIX}/s1/pages/faq`)
    expect(routeForStore('s1', `${PLAIN_PREFIX}/s2/pages/faq`)).toEqual({ kind: 'forbidden' })
  })
})

describe('the hand-back token', () => {
  const secret = 'test-secret-value'

  it('carries the nonce, signed', () => {
    const token = plainSkipToken(secret, 'abcDEF123456')
    expect(plainSkipNonce(secret, token)).toBe('abcDEF123456')
  })

  it('refuses a forged, altered or unsigned value', () => {
    const token = plainSkipToken(secret, 'abcDEF123456')
    expect(plainSkipNonce('other-secret', token)).toBeNull()
    expect(plainSkipNonce(secret, token.replace('abc', 'xyz'))).toBeNull()
    expect(plainSkipNonce(secret, 'abcDEF123456')).toBeNull()
    expect(plainSkipNonce(secret, null)).toBeNull()
    expect(plainSkipNonce('', token)).toBeNull()
  })
})

describe('islandScript', () => {
  it('is valid JavaScript with every value escaped', () => {
    const code = islandScript({
      bannerVersion: 3,
      region: 'ask' as const,
      tracking: { ga4: 'G-ABC123', gtm: 'GTM-ABC12', metaPixel: '1234567890', googleAds: '' },
      umami: { src: 'https://u.example/script.js</script>', websiteId: 'w', waitForConsent: true },
    })
    expect(code).not.toContain('</script>')
    expect(() => new Function(code)).not.toThrow()
  })
})
