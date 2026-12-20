import type { OfferPolicies } from '@commerce/core/offer-policies'
import { numericId } from '@commerce/core/theme-import'
import type { Metadata } from 'next'
import { headers } from 'next/headers'
import { SEO_DESCRIPTION_MAX, seoContent } from '@/data/seo'
import { MARKET_HEADERS, marketPath } from './markets'
import { type LdOption, variantOptionProps, variesBy } from './seo-variants'
import { originFromHost } from './store-resolver'

/** The shopper-facing origin of this request, for canonical and JSON-LD URLs. */
export async function requestOrigin(): Promise<string> {
  const h = await headers()
  // The Host the proxy routed on (never x-forwarded-host, which the client controls).
  const host = h.get('host') ?? 'localhost'
  const dev = host.startsWith('localhost') || host.includes('.localhost')
  return originFromHost(host, h.get('x-forwarded-proto'), dev)?.origin ?? 'http://localhost'
}

/**
 * JSON-LD as a script body. `<` becomes the six characters `<`, which JSON parsers
 * read back as `<` but an HTML parser never sees as a tag, so no value can close the script.
 */
export function jsonLd(data: unknown): { __html: string } {
  return { __html: JSON.stringify(data).replace(/</g, '\\u003c') }
}

export function breadcrumbList(origin: string, items: { name: string; path: string }[]) {
  return {
    '@type': 'BreadcrumbList',
    itemListElement: items.map((item, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      name: item.name,
      item: `${origin}${item.path}`,
    })),
  }
}

/** A meta description from free text: one line, cut on a word near the limit. */
export function metaDescription(text: string | null | undefined): string | undefined {
  const flat = (text ?? '').replace(/\s+/g, ' ').trim()
  if (!flat) return undefined
  if (flat.length <= SEO_DESCRIPTION_MAX) return flat
  const cut = flat.slice(0, SEO_DESCRIPTION_MAX - 1)
  const space = cut.lastIndexOf(' ')
  return `${(space > SEO_DESCRIPTION_MAX * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`
}

/** Paise as the decimal string schema.org prices use ("1499.00"). */
export function paiseToAmount(paise: number): string {
  return (paise / 100).toFixed(2)
}

type StoreIdentity = {
  name: string
  origin: string
  logoUrl?: string | null | undefined
  description?: string | undefined
  email?: string | null | undefined
  phone?: string | null | undefined
  /** The store's profiles (Theme settings › Social media), for `sameAs`. */
  sameAs?: readonly string[] | undefined
}

/**
 * Theme settings › Social media as `sameAs` profile URLs. WhatsApp is a chat link, not a
 * profile page, so it is left out.
 */
export function socialProfiles(links: readonly { platform: string; url: string }[]): string[] {
  return links.flatMap((l) => (l.platform === 'whatsapp' || !l.url ? [] : [l.url]))
}

/**
 * A collection's meta description: its own SEO description, else its body text, else one
 * written from its title, the first few products and the store, never the store-wide one.
 */
export function collectionDescription(c: {
  seoDescription: string | null | undefined
  plain: string
  title: string
  storeName: string
  products: readonly string[]
}): string | undefined {
  return metaDescription(
    c.seoDescription ||
      c.plain ||
      seoContent.autoDescription.collection(c.title, c.storeName, c.products),
  )
}

/**
 * A product's meta description: its own SEO description, else the prose of its body (`prose`,
 * empty for a bare spec dump), else a sentence from its title, brand and price.
 */
export function productDescription(p: {
  seoDescription: string | null | undefined
  prose: string
  title: string
  vendor: string | null
  storeName: string
  price: string | null
}): string | undefined {
  if (p.seoDescription || p.prose) return metaDescription(p.seoDescription || p.prose)
  const vendor = p.vendor && p.vendor.toLowerCase() !== p.storeName.toLowerCase() ? p.vendor : null
  return metaDescription(seoContent.autoDescription.product(p.title, p.storeName, vendor, p.price))
}

/** Organization + WebSite with a sitelinks search box, for the home page. */
export function storeGraph(s: StoreIdentity) {
  const org = `${s.origin}/#organization`
  const contact =
    s.email || s.phone
      ? {
          contactPoint: {
            '@type': 'ContactPoint',
            contactType: seoContent.customerService,
            ...(s.email ? { email: s.email } : {}),
            ...(s.phone ? { telephone: s.phone } : {}),
          },
        }
      : {}
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Organization',
        '@id': org,
        name: s.name,
        url: `${s.origin}/`,
        ...(s.logoUrl ? { logo: s.logoUrl } : {}),
        ...(s.sameAs?.length ? { sameAs: [...s.sameAs] } : {}),
        ...contact,
      },
      {
        '@type': 'WebSite',
        '@id': `${s.origin}/#website`,
        name: s.name,
        url: `${s.origin}/`,
        ...(s.description ? { description: s.description } : {}),
        publisher: { '@id': org },
        inLanguage: 'en-IN',
        potentialAction: {
          '@type': 'SearchAction',
          target: {
            '@type': 'EntryPoint',
            urlTemplate: `${s.origin}/search?q={search_term_string}`,
          },
          'query-input': 'required name=search_term_string',
        },
      },
    ],
  }
}

type ProductForLd = {
  handle: string
  title: string
  description: string | undefined
  vendor: string | null
  images: { url: string }[]
  variants: {
    id: string
    title: string
    sku: string | null
    barcode?: string | null | undefined
    pricePaise: number | null
    available: number
    purchasable?: boolean | undefined
    /** The option values this variant is (`options[].values[].id`), for its ProductGroup entry. */
    optionValueIds?: readonly string[] | undefined
    imageUrl?: string | null | undefined
  }[]
  /** The product's options (Size, Colour…); a product with several variants lists them. */
  options?: readonly LdOption[] | undefined
  preorder?: { enabled: boolean; shipDate?: string | null | undefined } | null | undefined
  /** Average and count of published reviews (Reviews app); null or absent with none. */
  rating?: { value: number; count: number } | null | undefined
  /** A few published reviews, for `review` (Google reads up to a handful). */
  reviews?: { author: string; rating: number; title: string; body: string }[] | undefined
  /** The store's returns and India shipping (`productOfferPolicies`), for merchant listings. */
  policies?: OfferPolicies | null | undefined
  /** The breadcrumb's middle step (`breadcrumbCollection`): the brand's or first collection. */
  collection?: { title: string; url: string } | null | undefined
}

/**
 * `gtin` from a variant's barcode when it is a real GTIN (8, 12, 13 or 14 digits); a store's own
 * codes in the barcode field are left out, as Google rejects an invalid gtin.
 */
export function gtinLd(barcode: string | null | undefined): { gtin?: string } {
  const code = barcode?.replace(/\s+/g, '') ?? ''
  return /^(\d{8}|\d{12,14})$/.test(code) ? { gtin: code } : {}
}

/** One year on, as YYYY-MM-DD: prices stay until the merchant changes them. */
const priceValidUntil = (now: Date) =>
  new Date(Date.UTC(now.getUTCFullYear() + 1, now.getUTCMonth(), now.getUTCDate()))
    .toISOString()
    .slice(0, 10)

/** `hasMerchantReturnPolicy`: the store's return window in India, or no returns at all. */
function returnPolicyLd(returns: OfferPolicies['returns']) {
  return returns.enabled
    ? {
        '@type': 'MerchantReturnPolicy',
        applicableCountry: 'IN',
        returnPolicyCategory: 'https://schema.org/MerchantReturnFiniteReturnWindow',
        merchantReturnDays: returns.windowDays,
        returnMethod: 'https://schema.org/ReturnByMail',
      }
    : {
        '@type': 'MerchantReturnPolicy',
        applicableCountry: 'IN',
        returnPolicyCategory: 'https://schema.org/MerchantReturnNotPermitted',
      }
}

/**
 * `shippingDetails` for one price: free when the store charges nothing or the price clears a
 * free-shipping threshold, else the cheapest flat India rate. Null when the store's rates
 * depend on weight or order value only (no single honest figure).
 */
function shippingLd(shipping: OfferPolicies['shipping'], pricePaise: number, currency: string) {
  const free =
    shipping === null || (shipping.freeAbovePaise !== null && pricePaise >= shipping.freeAbovePaise)
  const ratePaise = free ? 0 : shipping?.fromPaise
  if (ratePaise == null) return null
  return {
    '@type': 'OfferShippingDetails',
    shippingRate: {
      '@type': 'MonetaryAmount',
      value: paiseToAmount(ratePaise),
      currency,
    },
    shippingDestination: { '@type': 'DefinedRegion', addressCountry: 'IN' },
    ...(shipping
      ? {
          deliveryTime: {
            '@type': 'ShippingDeliveryTime',
            handlingTime: {
              '@type': 'QuantitativeValue',
              minValue: 0,
              maxValue: 1,
              unitCode: 'DAY',
            },
            transitTime: {
              '@type': 'QuantitativeValue',
              minValue: shipping.minDays,
              maxValue: shipping.maxDays,
              unitCode: 'DAY',
            },
          },
        }
      : {}),
  }
}

/**
 * Product with one Offer per variant (INR, stock), its rating and a few reviews when the
 * Reviews app has published ones, and its breadcrumb trail. With several variants it is a
 * ProductGroup whose `hasVariant` lists each priced variant as its own Product.
 */
export function productGraph(
  p: ProductForLd,
  origin: string,
  currency: string,
  storeName: string,
  now: Date = new Date(),
) {
  const url = `${origin}/products/${p.handle}`
  // The seller in full, not only by @id: the Organization node lives on the home page, and a
  // bare reference left Google with a seller that has no name.
  const seller = { '@type': 'Organization', '@id': `${origin}/#organization`, name: storeName }
  // India rates and returns only apply to rupee prices; a market abroad leaves them out.
  const facts = currency === 'INR' ? p.policies : null
  // Variants listed without a price (#913) have no offer to make yet.
  const priced = p.variants.flatMap((v) =>
    v.pricePaise == null ? [] : [{ ...v, pricePaise: v.pricePaise }],
  )
  const offers = priced.map((v) => ({
    '@type': 'Offer',
    // Each variant's own URL (Shopify's `?variant=`), so a merchant listing links the right one.
    url: p.variants.length > 1 ? `${url}?variant=${numericId(v.id)}` : url,
    ...(p.variants.length > 1 ? { name: v.title } : {}),
    ...(v.sku ? { sku: v.sku } : {}),
    ...gtinLd(v.barcode),
    price: paiseToAmount(v.pricePaise),
    priceCurrency: currency,
    availability:
      v.available > 0
        ? 'https://schema.org/InStock'
        : p.preorder?.enabled && v.purchasable
          ? 'https://schema.org/PreOrder'
          : 'https://schema.org/OutOfStock',
    // Google checks the feed's pre-order date against the page.
    ...(v.available <= 0 && v.purchasable && p.preorder?.enabled && p.preorder.shipDate
      ? { availabilityStarts: p.preorder.shipDate }
      : {}),
    itemCondition: 'https://schema.org/NewCondition',
    priceValidUntil: priceValidUntil(now),
    seller,
    ...(facts
      ? (() => {
          const shippingDetails = shippingLd(facts.shipping, v.pricePaise, currency)
          return {
            ...(shippingDetails ? { shippingDetails } : {}),
            hasMerchantReturnPolicy: returnPolicyLd(facts.returns),
          }
        })()
      : {}),
  }))
  const prices = priced.map((v) => v.pricePaise)
  // Several variants: a ProductGroup with one Product per priced variant (Google's product
  // variants markup), so an agent reads each variant's own price, stock, SKU and options.
  const grouped = p.variants.length > 1
  const options = p.options ?? []
  const varies = grouped ? variesBy(options) : []
  const variants = grouped
    ? priced.map((v, i) => ({
        '@type': 'Product',
        name: `${p.title} - ${v.title}`,
        url: offers[i]?.url ?? url,
        ...(v.sku ? { sku: v.sku } : {}),
        ...gtinLd(v.barcode),
        ...(v.imageUrl ? { image: v.imageUrl } : {}),
        ...variantOptionProps(options, v.optionValueIds),
        offers: offers[i],
      }))
    : []
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': grouped ? 'ProductGroup' : 'Product',
        '@id': `${url}#product`,
        name: p.title,
        url,
        ...(p.description ? { description: p.description } : {}),
        ...(p.images.length ? { image: p.images.map((i) => i.url) } : {}),
        brand: { '@type': 'Brand', name: p.vendor || storeName },
        ...(grouped
          ? {
              productGroupID: p.handle,
              ...(varies.length ? { variesBy: varies } : {}),
              ...(variants.length ? { hasVariant: variants } : {}),
            }
          : {}),
        ...(p.variants.length === 1 && p.variants[0]?.sku ? { sku: p.variants[0].sku } : {}),
        ...(p.variants.length === 1 ? gtinLd(p.variants[0]?.barcode) : {}),
        offers:
          offers.length === 0
            ? undefined
            : offers.length > 1
              ? {
                  '@type': 'AggregateOffer',
                  priceCurrency: currency,
                  lowPrice: paiseToAmount(Math.min(...prices)),
                  highPrice: paiseToAmount(Math.max(...prices)),
                  offerCount: offers.length,
                  offers,
                }
              : offers[0],
        ...(p.rating && p.rating.count > 0
          ? {
              aggregateRating: {
                '@type': 'AggregateRating',
                ratingValue: p.rating.value,
                reviewCount: p.rating.count,
                bestRating: 5,
                worstRating: 1,
              },
            }
          : {}),
        ...(p.reviews?.length
          ? {
              review: p.reviews.map((r) => ({
                '@type': 'Review',
                author: { '@type': 'Person', name: r.author },
                reviewRating: { '@type': 'Rating', ratingValue: r.rating, bestRating: 5 },
                ...(r.title ? { name: r.title } : {}),
                reviewBody: r.body,
              })),
            }
          : {}),
      },
      breadcrumbList(origin, [
        { name: seoContent.home, path: '/' },
        ...(p.collection ? [{ name: p.collection.title, path: p.collection.url }] : []),
        { name: p.title, path: `/products/${p.handle}` },
      ]),
    ],
  }
}

/** CollectionPage listing this page of products, and its breadcrumb trail. */
export function collectionGraph(
  c: { handle: string; title: string; description: string | undefined },
  items: { handle: string; title: string }[],
  firstPosition: number,
  total: number,
  origin: string,
) {
  const url = `${origin}/collections/${c.handle}`
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'CollectionPage',
        '@id': url,
        name: c.title,
        url,
        ...(c.description ? { description: c.description } : {}),
        mainEntity: {
          '@type': 'ItemList',
          numberOfItems: total,
          itemListElement: items.map((p, i) => ({
            '@type': 'ListItem',
            position: firstPosition + i,
            url: `${origin}/products/${p.handle}`,
            name: p.title,
          })),
        },
      },
      breadcrumbList(origin, [
        { name: seoContent.home, path: '/' },
        { name: seoContent.collections, path: '/collections' },
        { name: c.title, path: `/collections/${c.handle}` },
      ]),
    ],
  }
}

/** Every indexable URL is a path on this host; the store never canonicalises elsewhere. */
export function canonicalPath(path: string, page = 1): string {
  return page > 1 ? `${path}?page=${page}` : path
}

/** A `?page=` past the last one (nothing on it): answered 404 rather than as an empty copy. */
export const pastLastPage = (page: number, shown: number): boolean => page > 1 && shown === 0

/**
 * The canonical path of this request's page in its market: `/ae/products/x` on the UAE
 * subfolder, so each market's copy is indexed as its own page and not as a copy of India's.
 */
export async function marketCanonical(path: string, page = 1): Promise<string> {
  const prefix = (await headers()).get(MARKET_HEADERS.prefix) ?? ''
  return canonicalPath(marketPath(prefix, path), page)
}

/** Robots directive for pages that must never be indexed (cart, checkout, account). */
export const NO_INDEX = { index: false, follow: false } as const

/** The ownership tokens saved under Preferences › Search engine visibility. */
type VerificationTokens = { google: string; bing: string; meta: string; pinterest: string }

/**
 * Next's `verification` metadata for the saved tokens: Google Search Console, Bing
 * Webmaster Tools (`msvalidate.01`), Meta Business domain verification and Pinterest.
 * Tokens are validated to a plain character set when saved; blank ones add no tag.
 */
export function verificationMeta(t: VerificationTokens): Metadata['verification'] {
  const other: Record<string, string> = {}
  if (t.bing) other['msvalidate.01'] = t.bing
  if (t.meta) other['facebook-domain-verification'] = t.meta
  if (t.pinterest) other['p:domain_verify'] = t.pinterest
  if (!t.google && !Object.keys(other).length) return undefined
  return {
    ...(t.google ? { google: t.google } : {}),
    ...(Object.keys(other).length ? { other } : {}),
  }
}
