/**
 * The merchant facts in a store's structured data: the return policy, shipping (per offer and
 * store-wide), the sale (strikethrough) price, the store's address, and the thin-title fallback.
 * Pure; `productGraph` and `storeGraph` in `seo.ts` put them in place. The Rust storefront
 * writes the same JSON byte for byte (apps/storefront-rs/src/pages/render/merchant_ld.rs).
 *
 * Google's rules (read 24 Dec 2026):
 * - merchant listings: https://developers.google.com/search/docs/appearance/structured-data/merchant-listing
 * - return policy: https://developers.google.com/search/docs/appearance/structured-data/return-policy
 * - shipping policy: https://developers.google.com/search/docs/appearance/structured-data/shipping-policy
 */
import type { OfferPolicies } from '@commerce/core/offer-policies'

/** Paise as the decimal string schema.org prices use ("1499.00"). */
const amount = (paise: number): string => (paise / 100).toFixed(2)

const RETURN_METHOD = {
  mail: 'https://schema.org/ReturnByMail',
  in_store: 'https://schema.org/ReturnInStore',
  kiosk: 'https://schema.org/ReturnAtKiosk',
} as const

const RETURN_FEES = {
  free: 'https://schema.org/FreeReturn',
  customer: 'https://schema.org/ReturnFeesCustomerResponsibility',
} as const

const REFUND_TYPE = {
  full: 'https://schema.org/FullRefund',
  store_credit: 'https://schema.org/StoreCreditRefund',
  exchange: 'https://schema.org/ExchangeRefund',
} as const

const NOT_PERMITTED = {
  '@type': 'MerchantReturnPolicy',
  applicableCountry: 'IN',
  returnPolicyCategory: 'https://schema.org/MerchantReturnNotPermitted',
}

/**
 * `hasMerchantReturnPolicy`. With "Returns shown to Google" saved, the written policy's window,
 * refund type, method and fees (unset ones left out, never guessed); without it, the online
 * return requests switch: its window by mail, or no returns at all.
 */
export function returnPolicyLd(returns: OfferPolicies['returns']) {
  const g = returns.google ?? null
  if (!g) {
    return returns.enabled
      ? {
          '@type': 'MerchantReturnPolicy',
          applicableCountry: 'IN',
          returnPolicyCategory: 'https://schema.org/MerchantReturnFiniteReturnWindow',
          merchantReturnDays: returns.windowDays,
          returnMethod: 'https://schema.org/ReturnByMail',
        }
      : NOT_PERMITTED
  }
  if (!g.accepts) return NOT_PERMITTED
  return {
    '@type': 'MerchantReturnPolicy',
    applicableCountry: 'IN',
    returnPolicyCategory: 'https://schema.org/MerchantReturnFiniteReturnWindow',
    merchantReturnDays: g.windowDays,
    ...(g.returnMethod ? { returnMethod: RETURN_METHOD[g.returnMethod] } : {}),
    ...(g.returnFees ? { returnFees: RETURN_FEES[g.returnFees] } : {}),
    ...(g.refundType ? { refundType: REFUND_TYPE[g.refundType] } : {}),
  }
}

type Shipping = NonNullable<OfferPolicies['shipping']>

/** Settings › Shipping's handling days, else the old 0–1. */
const handlingOf = (shipping: Shipping) => shipping.handling ?? { minDays: 0, maxDays: 1 }

const days = (minValue: number, maxValue: number) => ({
  '@type': 'QuantitativeValue',
  minValue,
  maxValue,
  unitCode: 'DAY',
})

/**
 * `shippingDetails` for one price: free when the store charges nothing or the price clears a
 * free-shipping threshold, else the cheapest flat India rate. Null when the store's rates
 * depend on weight or order value only (no single honest figure).
 */
export function shippingLd(
  shipping: OfferPolicies['shipping'],
  pricePaise: number,
  currency: string,
) {
  const free =
    shipping === null || (shipping.freeAbovePaise !== null && pricePaise >= shipping.freeAbovePaise)
  const ratePaise = free ? 0 : shipping?.fromPaise
  if (ratePaise == null) return null
  return {
    '@type': 'OfferShippingDetails',
    shippingRate: { '@type': 'MonetaryAmount', value: amount(ratePaise), currency },
    shippingDestination: { '@type': 'DefinedRegion', addressCountry: 'IN' },
    ...(shipping
      ? {
          deliveryTime: {
            '@type': 'ShippingDeliveryTime',
            handlingTime: days(handlingOf(shipping).minDays, handlingOf(shipping).maxDays),
            transitTime: days(shipping.minDays, shipping.maxDays),
          },
        }
      : {}),
  }
}

/**
 * The MRP as Google's strikethrough price, when it is above the price paid: a
 * `UnitPriceSpecification` with `priceType` StrikethroughPrice beside the Offer's own `price`
 * (merchant listings, "Pricing with a sale price").
 */
export function strikethroughLd(
  pricePaise: number,
  mrpPaise: number | null | undefined,
  currency: string,
) {
  if (mrpPaise == null || mrpPaise <= pricePaise) return {}
  return {
    priceSpecification: {
      '@type': 'UnitPriceSpecification',
      priceType: 'https://schema.org/StrikethroughPrice',
      price: amount(mrpPaise),
      priceCurrency: currency,
    },
  }
}

/**
 * The store-wide `hasShippingService` for India (Google's shipping policy markup): the handling
 * days, the cheapest flat rate with its transit days, and free shipping above the threshold
 * (Google takes the lowest cost of the conditions that apply). Null with no honest figure.
 */
export function shippingServiceLd(shipping: OfferPolicies['shipping'], currency: string) {
  const where = { '@type': 'DefinedRegion', addressCountry: 'IN' }
  const rate = (paise: number) => ({ '@type': 'MonetaryAmount', value: amount(paise), currency })
  if (shipping === null) {
    return {
      '@type': 'ShippingService',
      shippingConditions: [
        { '@type': 'ShippingConditions', shippingDestination: where, shippingRate: rate(0) },
      ],
    }
  }
  const transitTime = {
    '@type': 'ServicePeriod',
    duration: days(shipping.minDays, shipping.maxDays),
  }
  const conditions = [
    ...(shipping.fromPaise != null
      ? [
          {
            '@type': 'ShippingConditions',
            shippingDestination: where,
            shippingRate: rate(shipping.fromPaise),
            transitTime,
          },
        ]
      : []),
    ...(shipping.freeAbovePaise != null
      ? [
          {
            '@type': 'ShippingConditions',
            shippingDestination: where,
            orderValue: {
              '@type': 'MonetaryAmount',
              minValue: amount(shipping.freeAbovePaise),
              currency,
            },
            shippingRate: rate(0),
            transitTime,
          },
        ]
      : []),
  ]
  if (!conditions.length) return null
  const h = handlingOf(shipping)
  return {
    '@type': 'ShippingService',
    handlingTime: { '@type': 'ServicePeriod', duration: days(h.minDays, h.maxDays) },
    shippingConditions: conditions,
  }
}

/** The store's address (Settings › General) as a `PostalAddress`; null without a street or city. */
export function postalAddressLd(
  a:
    | {
        line1: string
        line2: string
        city: string
        state: string
        pincode: string
        country: string
      }
    | null
    | undefined,
) {
  if (!a || (!a.line1 && !a.city)) return null
  const street = [a.line1, a.line2].filter(Boolean).join(', ')
  return {
    '@type': 'PostalAddress',
    ...(street ? { streetAddress: street } : {}),
    ...(a.city ? { addressLocality: a.city } : {}),
    ...(a.state ? { addressRegion: a.state } : {}),
    ...(a.pincode ? { postalCode: a.pincode } : {}),
    addressCountry: a.country || 'IN',
  }
}

/** Shorter than this, a product's title says too little on its own in search results. */
export const THIN_TITLE = 30

/**
 * A product page's title (before " | store"): the merchant's SEO title, else the product's;
 * a thin one gets its collection or brand after it, when neither is already in it nor the store.
 */
export function productTitle(p: {
  seoTitle: string | null | undefined
  title: string
  vendor: string | null | undefined
  collection: string | null | undefined
  storeName: string
}): string {
  if (p.seoTitle) return p.seoTitle
  if ([...p.title].length >= THIN_TITLE) return p.title
  const lower = p.title.toLowerCase()
  const store = p.storeName.toLowerCase()
  const extra = [p.collection, p.vendor].find(
    (x): x is string => !!x && !lower.includes(x.toLowerCase()) && x.toLowerCase() !== store,
  )
  return extra ? `${p.title} – ${extra}` : p.title
}

/** A collection page's title on page 2 and on: "Accessories – Page 2". */
export const pagedTitle = (title: string, page: number): string =>
  page > 1 ? `${title} – Page ${page}` : title
