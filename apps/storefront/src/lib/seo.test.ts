import { describe, expect, it } from 'vitest'
import {
  canonicalPath,
  collectionDescription,
  collectionGraph,
  gtinLd,
  jsonLd,
  metaDescription,
  pastLastPage,
  productDescription,
  productGraph,
  socialProfiles,
  storeGraph,
  verificationMeta,
} from './seo'
import {
  emptySitemapXml,
  llmsTxt,
  pageIndexPath,
  robotsTxt,
  type StoreIndex,
  sitemapXml,
  withoutRedirected,
} from './seo-files'

const origin = 'https://waimers.in'

/** Parse a graph back out of its script body, as a crawler would. */
const parsed = (data: unknown) => JSON.parse(jsonLd(data).__html)

const product = {
  handle: 'veil',
  title: 'Veil Glasspad',
  description: 'Fast glass.',
  vendor: 'AbyssGaming',
  images: [{ url: 'https://cdn/x.jpg' }],
  variants: [
    { id: 'v1', title: 'Black', sku: 'VEIL-B', pricePaise: 749900, available: 3 },
    { id: 'v2', title: 'White', sku: null, pricePaise: 799900, available: 0 },
  ],
}

const index: StoreIndex = {
  products: [
    { path: '/products/veil', title: 'Veil [Pro]', fromPaise: 749900, updatedAt: new Date(0) },
  ],
  collections: [{ path: '/collections/glass', title: 'Glass & more' }],
  pages: [{ path: '/pages/about', title: 'About' }],
  blog: [{ path: '/blogs/news/launch' }],
}

describe('JSON-LD', () => {
  it('cannot close its own script tag', () => {
    const body = jsonLd({ name: '</script><script>alert(1)</script>' }).__html
    expect(body).not.toContain('<')
    expect(JSON.parse(body).name).toBe('</script><script>alert(1)</script>')
  })

  it('describes the store as Organization and WebSite with a search action', () => {
    const graph = parsed(storeGraph({ name: 'Waimers', origin, email: 'hi@waimers.in' }))['@graph']
    expect(graph.map((n: { '@type': string }) => n['@type'])).toEqual(['OnlineStore', 'WebSite'])
    expect(graph[0].contactPoint.email).toBe('hi@waimers.in')
    expect(graph[1].potentialAction.target.urlTemplate).toBe(
      'https://waimers.in/search?q={search_term_string}',
    )
    expect(graph[1].publisher['@id']).toBe(graph[0]['@id'])
  })

  it('gives a product one offer per variant with INR prices and stock', () => {
    const [p, crumbs] = parsed(productGraph(product, origin, 'INR', 'Waimers'))['@graph']
    expect(p['@type']).toBe('ProductGroup')
    expect(p.brand.name).toBe('AbyssGaming')
    expect(p.offers).toMatchObject({
      '@type': 'AggregateOffer',
      lowPrice: '7499.00',
      highPrice: '7999.00',
      priceCurrency: 'INR',
      offerCount: 2,
    })
    // The range only: each offer lives in its variant, not twice.
    expect(p.offers.offers).toBeUndefined()
    expect(
      p.hasVariant.map((v: { offers: { availability: string } }) => v.offers.availability),
    ).toEqual(['https://schema.org/InStock', 'https://schema.org/OutOfStock'])
    expect(crumbs['@type']).toBe('BreadcrumbList')
    expect(crumbs.itemListElement.at(-1).item).toBe('https://waimers.in/products/veil')
  })

  it("links each variant's offer to its own URL and gives a real GTIN from the barcode", () => {
    const coded = {
      ...product,
      variants: [
        { ...product.variants[0], barcode: '8901234567890' },
        { ...product.variants[1], barcode: 'OWN-CODE' },
      ] as never,
    }
    const [p] = parsed(productGraph(coded, origin, 'INR', 'Waimers'))['@graph']
    expect(p.hasVariant[0].offers.url).toBe('https://waimers.in/products/veil?variant=v1')
    expect(p.hasVariant[0].offers.gtin).toBe('8901234567890')
    expect(p.hasVariant[1].offers.gtin).toBeUndefined()
    expect(gtinLd('0123 4567 8905')).toEqual({ gtin: '012345678905' })
    expect(gtinLd(null)).toEqual({})
  })

  it('models variants as a ProductGroup with one Product per priced variant', () => {
    const optioned = {
      ...product,
      options: [
        {
          name: 'Colour',
          values: [
            { id: 'c1', value: 'Black' },
            { id: 'c2', value: 'White' },
          ],
        },
        { name: 'Skates', values: [{ id: 's1', value: 'Glass' }] },
      ],
      variants: [
        { ...product.variants[0], optionValueIds: ['c1', 's1'], imageUrl: 'https://cdn/b.jpg' },
        { ...product.variants[1], optionValueIds: ['c2', 's1'] },
        { id: 'v3', title: 'Blue', sku: null, pricePaise: null, available: 1 },
      ] as never,
    }
    const [g] = parsed(productGraph(optioned, origin, 'INR', 'Waimers'))['@graph']
    expect(g['@type']).toBe('ProductGroup')
    expect(g.productGroupID).toBe('veil')
    expect(g.variesBy).toEqual(['https://schema.org/color'])
    // The unpriced Blue has no offer, so it is left out (#913).
    expect(g.hasVariant).toHaveLength(2)
    const [black, white] = g.hasVariant
    expect(black).toMatchObject({
      '@type': 'Product',
      name: 'Veil Glasspad - Black',
      sku: 'VEIL-B',
      color: 'Black',
      image: 'https://cdn/b.jpg',
      url: 'https://waimers.in/products/veil?variant=v1',
      additionalProperty: [{ '@type': 'PropertyValue', name: 'Skates', value: 'Glass' }],
    })
    expect(black.offers.price).toBe('7499.00')
    // No SKU and no GTIN: a stable id from the group's id and the variant's number.
    expect(white.sku).toBe('veil-v2')
    expect(white.offers.availability).toBe('https://schema.org/OutOfStock')
  })

  it('makes no offer for a variant listed without a price (#913)', () => {
    const pending = { id: 'v3', title: 'Blue', sku: null, pricePaise: null, available: 4 }
    const [mixed] = parsed(
      productGraph({ ...product, variants: [...product.variants, pending] }, origin, 'INR', 'W'),
    )['@graph']
    expect(mixed.offers.offerCount).toBe(2)
    expect(mixed.offers.lowPrice).toBe('7499.00')
    const [none] = parsed(productGraph({ ...product, variants: [pending] }, origin, 'INR', 'W'))[
      '@graph'
    ]
    expect(none.offers).toBeUndefined()
  })

  it('uses a single Offer, and the store as brand, for a one-variant product', () => {
    const one = { ...product, vendor: null, variants: [product.variants[0] as never] }
    const [p] = parsed(productGraph(one, origin, 'INR', 'Waimers'))['@graph']
    expect(p.offers['@type']).toBe('Offer')
    expect(p.sku).toBe('VEIL-B')
    expect(p.brand.name).toBe('Waimers')
  })

  it("gives every offer Google's merchant-listing fields: seller, price validity, shipping, returns", () => {
    const policies = {
      returns: { enabled: true, windowDays: 7, google: null },
      shipping: { fromPaise: 9900, freeAbovePaise: 799900, minDays: 2, maxDays: 5, handling: null },
    }
    const now = new Date('2026-11-08T10:00:00Z')
    const [p] = parsed(productGraph({ ...product, policies }, origin, 'INR', 'Waimers', now))[
      '@graph'
    ]
    const [black, white] = p.hasVariant.map((v: { offers: unknown }) => v.offers)
    expect(black.seller).toEqual({
      '@type': 'Organization',
      '@id': 'https://waimers.in/#organization',
      name: 'Waimers',
    })
    expect(black.priceValidUntil).toBe('2027-11-08')
    // ₹7,499 pays the ₹99 rate; ₹7,999 clears the free-shipping threshold.
    expect(black.shippingDetails.shippingRate).toEqual({
      '@type': 'MonetaryAmount',
      value: '99.00',
      currency: 'INR',
    })
    expect(white.shippingDetails.shippingRate.value).toBe('0.00')
    expect(black.shippingDetails.shippingDestination.addressCountry).toBe('IN')
    expect(black.shippingDetails.deliveryTime.transitTime).toMatchObject({
      minValue: 2,
      maxValue: 5,
      unitCode: 'DAY',
    })
    expect(black.hasMerchantReturnPolicy).toEqual({
      '@type': 'MerchantReturnPolicy',
      applicableCountry: 'IN',
      returnPolicyCategory: 'https://schema.org/MerchantReturnFiniteReturnWindow',
      merchantReturnDays: 7,
      returnMethod: 'https://schema.org/ReturnByMail',
    })
  })

  it('says when returns are off, and leaves shipping out when no single rate applies', () => {
    const policies = {
      returns: { enabled: false, windowDays: 7, google: null },
      shipping: { fromPaise: null, freeAbovePaise: null, minDays: 2, maxDays: 5, handling: null },
    }
    const [p] = parsed(productGraph({ ...product, policies }, origin, 'INR', 'W'))['@graph']
    const [offer] = p.hasVariant.map((v: { offers: unknown }) => v.offers)
    expect(offer.hasMerchantReturnPolicy.returnPolicyCategory).toBe(
      'https://schema.org/MerchantReturnNotPermitted',
    )
    expect(offer.shippingDetails).toBeUndefined()
    // No India rates at all: shipping is free, as checkout charges it.
    const [free] = parsed(
      productGraph({ ...product, policies: { ...policies, shipping: null } }, origin, 'INR', 'W'),
    )['@graph']
    expect(free.hasVariant[0].offers.shippingDetails.shippingRate.value).toBe('0.00')
    // A price in another currency carries no India shipping or returns.
    const [abroad] = parsed(productGraph({ ...product, policies }, origin, 'USD', 'W'))['@graph']
    expect(abroad.hasVariant[0].offers.hasMerchantReturnPolicy).toBeUndefined()
  })

  it('lists a collection page with absolute URLs and running positions', () => {
    const graph = parsed(
      collectionGraph(
        { handle: 'glass', title: 'Glass', description: undefined },
        [{ handle: 'veil', title: 'Veil' }],
        25,
        30,
        origin,
      ),
    )['@graph']
    expect(graph[0]['@type']).toBe('CollectionPage')
    expect(graph[0].mainEntity.itemListElement[0]).toMatchObject({
      position: 25,
      url: 'https://waimers.in/products/veil',
    })
    expect(graph[1].itemListElement).toHaveLength(3)
  })

  it("puts the product's collection between Home and the product in its breadcrumb", () => {
    const withCrumb = {
      ...product,
      collection: { title: 'AbyssGaming', url: '/collections/abyss' },
    }
    const crumbs = parsed(productGraph(withCrumb, origin, 'INR', 'Waimers'))['@graph'][1]
    expect(crumbs.itemListElement.map((i: { name: string }) => i.name)).toEqual([
      'Home',
      'AbyssGaming',
      'Veil Glasspad',
    ])
    expect(crumbs.itemListElement[1].item).toBe('https://waimers.in/collections/abyss')
    const bare = parsed(productGraph(product, origin, 'INR', 'Waimers'))['@graph'][1]
    expect(bare.itemListElement).toHaveLength(2)
  })

  it('gives the Organization its logo and social profiles, without the WhatsApp chat link', () => {
    const sameAs = socialProfiles([
      { platform: 'instagram', url: 'https://instagram.com/waimers' },
      { platform: 'whatsapp', url: 'https://wa.me/919999999999' },
    ])
    const [org] = parsed(
      storeGraph({ name: 'Waimers', origin, logoUrl: 'https://cdn/logo.png', sameAs }),
    )['@graph']
    expect(org.logo).toBe('https://cdn/logo.png')
    expect(org.sameAs).toEqual(['https://instagram.com/waimers'])
    expect(parsed(storeGraph({ name: 'Waimers', origin }))['@graph'][0].sameAs).toBeUndefined()
  })
})

describe('written-for-you descriptions', () => {
  const collection = { seoDescription: null, plain: '', title: 'ATK', storeName: 'Waimers' }

  it("writes a collection's from its title, first products and the store", () => {
    expect(collectionDescription({ ...collection, products: ['ATK X1', 'ATK Blazing Sky'] })).toBe(
      'Shop ATK at Waimers: ATK X1, ATK Blazing Sky and more.',
    )
    expect(collectionDescription({ ...collection, products: [] })).toBe('Shop ATK at Waimers.')
  })

  it("keeps a collection's own words first: SEO description, then body", () => {
    const own = { ...collection, products: ['ATK X1'] }
    expect(collectionDescription({ ...own, seoDescription: 'Light mice.' })).toBe('Light mice.')
    expect(collectionDescription({ ...own, plain: 'ATK mice and pads.' })).toBe(
      'ATK mice and pads.',
    )
  })

  it("writes a product's from title, brand and price when its body is a bare spec dump", () => {
    const p = { seoDescription: null, prose: '', title: 'X1', vendor: 'ATK', storeName: 'Waimers' }
    expect(productDescription({ ...p, price: '₹4,999' })).toBe(
      'Buy X1 by ATK at Waimers, from ₹4,999.',
    )
    // The store's own brand is not repeated.
    expect(productDescription({ ...p, vendor: 'waimers', price: null })).toBe('Buy X1 at Waimers.')
    expect(productDescription({ ...p, prose: 'A light mouse.', price: null })).toBe(
      'A light mouse.',
    )
    expect(productDescription({ ...p, seoDescription: 'Own.', prose: 'x', price: null })).toBe(
      'Own.',
    )
  })
})

describe('metadata helpers', () => {
  it('cuts long descriptions on a word and flattens whitespace', () => {
    expect(metaDescription('  a\n b  ')).toBe('a b')
    expect(metaDescription('')).toBeUndefined()
    const long = metaDescription('word '.repeat(80)) ?? ''
    expect(long.length).toBeLessThanOrEqual(160)
    expect(long.endsWith('word…')).toBe(true)
  })

  it('canonicalises page 1 to the bare path', () => {
    expect(canonicalPath('/collections/glass')).toBe('/collections/glass')
    expect(canonicalPath('/collections/glass', 2)).toBe('/collections/glass?page=2')
  })

  it('treats an empty page after the first as past the last page', () => {
    expect(pastLastPage(6, 0)).toBe(true)
    expect(pastLastPage(2, 24)).toBe(false)
    // Page 1 of an empty collection still renders (noindex), it is not a 404.
    expect(pastLastPage(1, 0)).toBe(false)
  })
})

describe('crawler files', () => {
  it('robots.txt keeps private paths out and points at the sitemap', () => {
    const txt = robotsTxt(origin, { search: true, ai: true })
    expect(txt).toContain('Disallow: /checkout')
    expect(txt).toContain('Disallow: /account')
    // Endpoints and token links Google crawled; real pages that start with the word stay open.
    for (const p of ['/theme-actions/', '/newsletter/confirm/', '/unsubscribe/', '/cod/']) {
      expect(txt.split('\n')).toContain(`Disallow: ${p}`)
    }
    expect(txt.split('\n')).not.toContain('Disallow: /cod')
    // Sorted views carry noindex, which a crawler blocked by robots.txt never reads.
    expect(txt).not.toContain('sort=')
    expect(txt).toContain('Sitemap: https://waimers.in/sitemap.xml')
    expect(txt).not.toContain('GPTBot')
    expect(robotsTxt(origin, { search: false, ai: false })).toBe('User-agent: *\nDisallow: /\n')
  })

  it('robots.txt turns AI crawlers away in their own group when they are off', () => {
    const txt = robotsTxt(origin, { search: true, ai: false })
    expect(txt.startsWith('User-agent: GPTBot\n')).toBe(true)
    expect(txt).toContain('User-agent: ClaudeBot\n')
    expect(txt).toContain('User-agent: Google-Extended\n')
    // The AI group shuts everything; the general group still welcomes search engines.
    expect(txt).toContain('User-agent: Amazonbot\nDisallow: /\n\nUser-agent: *\nAllow: /\n')
    expect(txt).toContain('Sitemap: https://waimers.in/sitemap.xml')
  })

  it('sitemap.xml lists every indexable URL, escaped, with lastmod when known', () => {
    const xml = sitemapXml(origin, index)
    expect(xml).toContain('<loc>https://waimers.in/</loc>')
    expect(xml).toContain(
      '<loc>https://waimers.in/products/veil</loc><lastmod>1970-01-01T00:00:00.000Z</lastmod>',
    )
    expect(xml.match(/<url>/g)).toHaveLength(6)
    // Shopify's child sitemaps each list their part.
    expect(sitemapXml(origin, index, 'products').match(/<url>/g)).toHaveLength(1)
    expect(sitemapXml(origin, index, 'collections')).toContain('/collections/glass')
    expect(sitemapXml(origin, index, 'pages')).not.toContain('/products/')
    expect(emptySitemapXml()).not.toContain('<url>')
  })

  it('lists each page at the URL that answers it', () => {
    expect(pageIndexPath('about-us')).toBe('/pages/about-us')
    // Policies redirect to their own route; a fixed route owns the wishlist handle.
    expect(pageIndexPath('refund-policy')).toBe('/policies/refund-policy')
    expect(pageIndexPath('wishlist')).toBeNull()
  })

  it('leaves out every URL a redirect sends elsewhere', () => {
    const pruned = withoutRedirected(
      {
        ...index,
        products: [...index.products, { path: '/products/Old-Mouse', title: 'Old', fromPaise: 1 }],
      },
      new Set(['/products/old-mouse', '/blogs/news/launch']),
    )
    expect(pruned.products.map((p) => p.path)).toEqual(['/products/veil'])
    expect(pruned.blog).toEqual([])
    expect(pruned.collections).toEqual(index.collections)
    expect(withoutRedirected(index, new Set())).toBe(index)
  })

  it('llms.txt is a Markdown map with safe link text', () => {
    const md = llmsTxt(origin, { name: 'Waimers', description: 'Glass\npads.' }, index)
    expect(md.startsWith('# Waimers\n\n> Glass pads.')).toBe(true)
    expect(md).toContain('- [Veil Pro](https://waimers.in/products/veil): from ₹7,499')
    expect(md).toContain('## Collections')
    expect(md).toContain('- [sitemap.xml](https://waimers.in/sitemap.xml)')
  })
})

describe('site verification tags', () => {
  const blank = { google: '', bing: '', meta: '', pinterest: '' }

  it('adds nothing when no token is saved', () => {
    expect(verificationMeta(blank)).toBeUndefined()
  })

  it('names each console its own meta tag', () => {
    expect(
      verificationMeta({
        google: 'g-token',
        bing: 'b-token',
        meta: 'm-token',
        pinterest: 'p-token',
      }),
    ).toEqual({
      google: 'g-token',
      other: {
        'msvalidate.01': 'b-token',
        'facebook-domain-verification': 'm-token',
        'p:domain_verify': 'p-token',
      },
    })
    expect(verificationMeta({ ...blank, meta: 'm-token' })).toEqual({
      other: { 'facebook-domain-verification': 'm-token' },
    })
  })
})
