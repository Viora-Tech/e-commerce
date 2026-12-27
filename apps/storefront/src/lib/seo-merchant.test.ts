import type { OfferPolicies } from '@commerce/core/offer-policies'
import { describe, expect, it } from 'vitest'
import { htmlLang } from './markets'
import { jsonLd, productGraph, storeGraph } from './seo'
import { type StoreIndex, sitemapXml } from './seo-files'
import { pagedTitle, productTitle, returnPolicyLd } from './seo-merchant'

/*
 * Shapes checked against Google's required and recommended fields (read 24 Dec 2026):
 * merchant listings (Offer, sale price), product variants (ProductGroup), return policy,
 * shipping policy and Organization (OnlineStore) markup.
 */

const origin = 'https://waimers.in'
const parsed = (data: unknown) => JSON.parse(jsonLd(data).__html)

const policies = (over: Partial<OfferPolicies> = {}): OfferPolicies => ({
  returns: { enabled: false, windowDays: 7, google: null },
  shipping: {
    fromPaise: 9900,
    freeAbovePaise: 99900,
    minDays: 4,
    maxDays: 7,
    handling: null,
  },
  ...over,
})

const ariaVariant = {
  id: '01a2-v1',
  title: 'Default',
  sku: null,
  pricePaise: 1149900,
  mrpPaise: 1249900 as number | null,
  available: 3,
}

const aria = {
  handle: 'dysphoria-aria-glasspad',
  title: 'DYSPHORIA ARIA Glasspad',
  description: 'Glass.',
  vendor: 'Dysphoria',
  images: [{ url: 'https://cdn/a.webp' }],
  variants: [ariaVariant],
}

describe('sale price (merchant listings: StrikethroughPrice)', () => {
  it('keeps the price paid in `price` and the MRP as a StrikethroughPrice spec', () => {
    const [p] = parsed(productGraph(aria, origin, 'INR', 'Waimers'))['@graph']
    expect(p.offers.price).toBe('11499.00')
    expect(p.offers.priceSpecification).toEqual({
      '@type': 'UnitPriceSpecification',
      priceType: 'https://schema.org/StrikethroughPrice',
      price: '12499.00',
      priceCurrency: 'INR',
    })
  })

  it('sends no list price when the MRP is not above the price', () => {
    for (const mrpPaise of [null, 1149900, 999900]) {
      const v = { ...ariaVariant, mrpPaise }
      const [p] = parsed(productGraph({ ...aria, variants: [v] }, origin, 'INR', 'W'))['@graph']
      expect(p.offers.priceSpecification).toBeUndefined()
    }
  })
})

describe('handling time (Settings › Shipping)', () => {
  it('keeps 0–1 days until the merchant sets it', () => {
    const [p] = parsed(productGraph({ ...aria, policies: policies() }, origin, 'INR', 'W'))[
      '@graph'
    ]
    expect(p.offers.shippingDetails.deliveryTime.handlingTime).toMatchObject({
      minValue: 0,
      maxValue: 1,
    })
  })

  it("sends the store's own handling and transit days", () => {
    const shipping = {
      ...(policies().shipping as NonNullable<OfferPolicies['shipping']>),
      handling: { minDays: 2, maxDays: 3 },
    }
    const [p] = parsed(
      productGraph({ ...aria, policies: policies({ shipping }) }, origin, 'INR', 'W'),
    )['@graph']
    const time = p.offers.shippingDetails.deliveryTime
    expect(time.handlingTime).toEqual({
      '@type': 'QuantitativeValue',
      minValue: 2,
      maxValue: 3,
      unitCode: 'DAY',
    })
    expect(time.transitTime).toMatchObject({ minValue: 4, maxValue: 7, unitCode: 'DAY' })
  })
})

describe('returns shown to Google', () => {
  it('follows the return requests switch when never saved (today’s output)', () => {
    expect(returnPolicyLd({ enabled: false, windowDays: 7, google: null })).toEqual({
      '@type': 'MerchantReturnPolicy',
      applicableCountry: 'IN',
      returnPolicyCategory: 'https://schema.org/MerchantReturnNotPermitted',
    })
  })

  it('says what the written policy says: faulty items in 7 days, store credit', () => {
    const google = {
      accepts: true,
      windowDays: 7,
      refundType: 'store_credit' as const,
      returnMethod: null,
      returnFees: null,
    }
    // Returns app off, policy saved: the policy wins.
    expect(returnPolicyLd({ enabled: false, windowDays: 30, google })).toEqual({
      '@type': 'MerchantReturnPolicy',
      applicableCountry: 'IN',
      returnPolicyCategory: 'https://schema.org/MerchantReturnFiniteReturnWindow',
      merchantReturnDays: 7,
      refundType: 'https://schema.org/StoreCreditRefund',
    })
  })

  it('writes method and fees only when the merchant chose them', () => {
    const ld = returnPolicyLd({
      enabled: true,
      windowDays: 7,
      google: {
        accepts: true,
        windowDays: 10,
        refundType: 'full',
        returnMethod: 'mail',
        returnFees: 'free',
      },
    })
    expect(ld).toMatchObject({
      merchantReturnDays: 10,
      returnMethod: 'https://schema.org/ReturnByMail',
      returnFees: 'https://schema.org/FreeReturn',
      refundType: 'https://schema.org/FullRefund',
    })
    const none = returnPolicyLd({
      enabled: true,
      windowDays: 7,
      google: {
        accepts: false,
        windowDays: 7,
        refundType: null,
        returnMethod: null,
        returnFees: null,
      },
    })
    expect(none.returnPolicyCategory).toBe('https://schema.org/MerchantReturnNotPermitted')
  })
})

describe('variants Google understands (ProductGroup)', () => {
  const atk = {
    handle: 'atk-a9',
    title: 'ATK A9',
    description: undefined,
    vendor: 'ATK',
    images: [],
    options: [
      {
        name: 'Model',
        values: [
          { id: 'm1', value: 'A9' },
          { id: 'm2', value: 'SE 2.0' },
        ],
      },
      { name: 'Shell Colour', values: [{ id: 'c1', value: 'White' }] },
      { name: 'Cable color', values: [{ id: 'k1', value: 'Black' }] },
      { name: 'Pad size', values: [{ id: 's1', value: 'XL' }] },
    ],
    variants: [
      {
        id: 'v1',
        title: 'A9 / White',
        sku: 'ATK-A9-W',
        pricePaise: 500000,
        available: 1,
        optionValueIds: ['m1', 'c1', 'k1', 's1'],
      },
      {
        id: 'v2',
        title: 'SE 2.0 / White',
        sku: null,
        pricePaise: 600000,
        available: 1,
        optionValueIds: ['m2', 'c1', 'k1', 's1'],
      },
    ],
  }

  it('lists every option Google reads in variesBy, by word, once', () => {
    const [g] = parsed(productGraph(atk, origin, 'INR', 'W'))['@graph']
    expect(g.productGroupID).toBe('atk-a9')
    expect(g.variesBy).toEqual(['https://schema.org/color', 'https://schema.org/size'])
    const [first] = g.hasVariant
    expect(first.color).toBe('White')
    expect(first.size).toBe('XL')
    // Model is not one of Google's six; the second colour option is not the colour.
    expect(first.additionalProperty).toEqual([
      { '@type': 'PropertyValue', name: 'Model', value: 'A9' },
      { '@type': 'PropertyValue', name: 'Cable color', value: 'Black' },
    ])
  })

  it('gives every variant a unique id and keeps the group block small', () => {
    const [g] = parsed(productGraph(atk, origin, 'INR', 'W'))['@graph']
    const ids = g.hasVariant.map((v: { sku: string }) => v.sku)
    expect(ids).toEqual(['ATK-A9-W', 'atk-a9-v2'])
    expect(new Set(ids).size).toBe(ids.length)
    // Each variant carries a full Offer (Google's required price and currency).
    for (const v of g.hasVariant) {
      expect(v.offers).toMatchObject({ '@type': 'Offer', priceCurrency: 'INR' })
      expect(Number(v.offers.price)).toBeGreaterThan(0)
    }
    expect(g.offers).toEqual({
      '@type': 'AggregateOffer',
      priceCurrency: 'INR',
      lowPrice: '5000.00',
      highPrice: '6000.00',
      offerCount: 2,
    })
  })
})

describe('the store on the home page (OnlineStore)', () => {
  const store = (over: Partial<Parameters<typeof storeGraph>[0]> = {}) =>
    parsed(
      storeGraph({
        name: 'Waimers',
        origin,
        logoUrl: 'https://waimers.in/logo.png',
        sameAs: ['https://instagram.com/waimers'],
        address: {
          line1: '12 Market Road',
          line2: '',
          city: 'New Delhi',
          state: 'Delhi',
          pincode: '110001',
          country: 'IN',
        },
        policies: policies(),
        ...over,
      }),
    )['@graph'][0]

  it('names the store with its logo, profiles and address', () => {
    const org = store()
    expect(org['@type']).toBe('OnlineStore')
    expect(org.logo).toBe('https://waimers.in/logo.png')
    expect(org.sameAs).toEqual(['https://instagram.com/waimers'])
    expect(org.address).toEqual({
      '@type': 'PostalAddress',
      streetAddress: '12 Market Road',
      addressLocality: 'New Delhi',
      addressRegion: 'Delhi',
      postalCode: '110001',
      addressCountry: 'IN',
    })
    expect(org.vatID).toBeUndefined()
    expect(org.taxID).toBeUndefined()
  })

  it('carries the store-wide return policy and India shipping service', () => {
    const org = store()
    expect(org.hasMerchantReturnPolicy.returnPolicyCategory).toBe(
      'https://schema.org/MerchantReturnNotPermitted',
    )
    expect(org.hasShippingService).toEqual({
      '@type': 'ShippingService',
      handlingTime: {
        '@type': 'ServicePeriod',
        duration: { '@type': 'QuantitativeValue', minValue: 0, maxValue: 1, unitCode: 'DAY' },
      },
      shippingConditions: [
        {
          '@type': 'ShippingConditions',
          shippingDestination: { '@type': 'DefinedRegion', addressCountry: 'IN' },
          shippingRate: { '@type': 'MonetaryAmount', value: '99.00', currency: 'INR' },
          transitTime: {
            '@type': 'ServicePeriod',
            duration: { '@type': 'QuantitativeValue', minValue: 4, maxValue: 7, unitCode: 'DAY' },
          },
        },
        {
          '@type': 'ShippingConditions',
          shippingDestination: { '@type': 'DefinedRegion', addressCountry: 'IN' },
          orderValue: { '@type': 'MonetaryAmount', minValue: '999.00', currency: 'INR' },
          shippingRate: { '@type': 'MonetaryAmount', value: '0.00', currency: 'INR' },
          transitTime: {
            '@type': 'ServicePeriod',
            duration: { '@type': 'QuantitativeValue', minValue: 4, maxValue: 7, unitCode: 'DAY' },
          },
        },
      ],
    })
  })

  it('leaves out what it does not know', () => {
    const org = store({ address: null, policies: null, logoUrl: null, sameAs: [] })
    expect(Object.keys(org)).toEqual(['@type', '@id', 'name', 'url'])
  })
})

describe('titles', () => {
  it('adds the collection or brand to a thin product title, never over an SEO title', () => {
    const base = { vendor: 'Dysphoria', collection: 'Glass pads', storeName: 'Waimers' }
    expect(productTitle({ ...base, seoTitle: null, title: 'ARIA' })).toBe('ARIA – Glass pads')
    expect(productTitle({ ...base, seoTitle: 'Mine', title: 'ARIA' })).toBe('Mine')
    expect(productTitle({ ...base, seoTitle: null, collection: null, title: 'ARIA' })).toBe(
      'ARIA – Dysphoria',
    )
    // Already named, or the store itself: nothing to add.
    expect(
      productTitle({ ...base, seoTitle: null, collection: 'Dysphoria', title: 'Dysphoria ARIA' }),
    ).toBe('Dysphoria ARIA')
    expect(
      productTitle({
        seoTitle: null,
        title: 'Pad',
        vendor: 'Waimers',
        collection: null,
        storeName: 'Waimers',
      }),
    ).toBe('Pad')
    const long = 'DYSPHORIA ARIA Glasspad Extra Large'
    expect(productTitle({ ...base, seoTitle: null, title: long })).toBe(long)
  })

  it('numbers collection pages after the first', () => {
    expect(pagedTitle('Accessories', 1)).toBe('Accessories')
    expect(pagedTitle('Accessories', 2)).toBe('Accessories – Page 2')
  })

  it('writes the language with the market country for a one-country market', () => {
    expect(htmlLang('en', 'IN')).toBe('en-IN')
    expect(htmlLang('en', null)).toBe('en-IN')
    expect(htmlLang('en', 'AE,SA')).toBe('en')
    expect(htmlLang('en-GB', 'IN')).toBe('en-GB')
  })
})

describe('image sitemap', () => {
  it('lists each product picture as an absolute image:loc', () => {
    const index: StoreIndex = {
      products: [
        {
          path: '/products/aria',
          title: 'ARIA',
          fromPaise: 1,
          images: ['https://cdn/a&b.webp', '/media/b.png'],
        },
      ],
      collections: [],
      pages: [],
      blog: [],
    }
    const xml = sitemapXml(origin, index, 'products')
    expect(xml).toContain('xmlns:image="http://www.google.com/schemas/sitemap-image/1.1"')
    expect(xml).toContain(
      '<url><loc>https://waimers.in/products/aria</loc><image:image><image:loc>https://cdn/a&amp;b.webp</image:loc></image:image><image:image><image:loc>https://waimers.in/media/b.png</image:loc></image:image></url>',
    )
  })
})
