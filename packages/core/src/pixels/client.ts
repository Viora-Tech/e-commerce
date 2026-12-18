/** SOURCE OF TRUTH: Pixels app rules shared by the storefront, admin and worker — WHAT: event names, event ids, which Purchase trigger fires on which order event, the consent gate and skip reasons / WHY: browser and server copies of an event must agree on the id and on whether it is sent at all, so the rules live in one pure module */
import type {
  PixelEventName,
  PixelPurchaseTrigger,
  PixelSkipReason,
  PixelTracking,
} from '@commerce/db'
import { type BannerRegions, consentRequiredIn } from '../online-store/consent'

/*
 * Pure: no database, no node:crypto. The storefront's browser code imports it through
 * `@commerce/core/pixels`. Design: docs/superpowers/specs/2026-10-24-pixels-design.md §4.
 */

export * from './match'
export type { PixelEventName, PixelPurchaseTrigger, PixelSkipReason, PixelTracking }

export const PIXEL_EVENTS = [
  'PageView',
  'ViewContent',
  'AddToCart',
  'InitiateCheckout',
  'AddPaymentInfo',
  'Purchase',
  'Search',
] as const satisfies readonly PixelEventName[]

export const PURCHASE_TRIGGERS = [
  'placed',
  'paid',
  'delivered',
  'paid_or_delivered',
] as const satisfies readonly PixelPurchaseTrigger[]

/** At most this many pixels per store (design §3, builder's call). */
export const MAX_PIXELS_PER_STORE = 10

/** Meta accepts server events up to 7 days after `event_time`. */
export const META_MAX_EVENT_AGE_MS = 7 * 24 * 60 * 60 * 1000

/** The log keeps 30 days. */
export const PIXEL_LOG_RETENTION_DAYS = 30

const PIXEL_ID = /^[0-9]{10,20}$/

export function isPixelEventName(value: unknown): value is PixelEventName {
  return typeof value === 'string' && (PIXEL_EVENTS as readonly string[]).includes(value)
}

export function isMetaPixelId(value: string): boolean {
  return PIXEL_ID.test(value.trim())
}

// Event ids. The browser `fbq(..., {eventID})` and the server `event_id` must be equal, so
// Meta counts the event once (48 h window). Purchase, InitiateCheckout and AddToCart are
// derived from records both sides know (AddPaymentInfo from the cart and the method picked);
// PageView and ViewContent get a fresh UUID.

const ID_PART = /^[A-Za-z0-9-]{1,64}$/

export function purchaseEventId(orderId: string): string {
  return `ord_${orderId}`
}

export function initiateCheckoutEventId(cartId: string): string {
  return `ic_${cartId}`
}

/**
 * One per cart and way to pay: picking another method is a new event, picking one again is not.
 * The method id is folded to lowercase letters, digits and hyphens so the id stays in one shape.
 */
export function addPaymentInfoEventId(cartId: string, methodId: string): string {
  const method = methodId
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .slice(0, 40)
  return `api_${cartId}_${method || 'method'}`
}

/** `n` counts the adds to that line, so adding the same line twice is two events. */
export function addToCartEventId(cartLineId: string, n: number): string {
  return `atc_${cartLineId}_${Math.max(1, Math.floor(n))}`
}

/**
 * An event id from the browser, accepted only in the shapes we mint: `ord_`, `ic_`, `atc_`, `api_` or a
 * bare UUID. Anything else is refused, so a page cannot write arbitrary text into the log.
 */
export function isValidEventId(name: PixelEventName, id: string): boolean {
  if (id.length > 120) return false
  if (name === 'Purchase') return id.startsWith('ord_') && ID_PART.test(id.slice(4))
  if (name === 'InitiateCheckout') return id.startsWith('ic_') && ID_PART.test(id.slice(3))
  if (name === 'AddToCart') return /^atc_[A-Za-z0-9-]{1,64}_\d{1,4}$/.test(id)
  if (name === 'AddPaymentInfo') return /^api_[A-Za-z0-9-]{1,64}_[a-z0-9-]{1,40}$/.test(id)
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)
}

// Page URLs. Meta gets the page as `event_source_url` and the order keeps it as its landing
// page, so only the parts that say where the shopper came from survive: no `?t=` order token,
// no `?email=` from a mail link, no search text, no fragment.

/** Query parameters a page URL keeps: campaign tags and ad click ids. */
const KEPT_URL_PARAMS = /^(utm_[a-z]+|fbclid|gclid|gbraid|wbraid|ttclid|variant)$/

/** The page URL with every other query parameter and the fragment removed; null if unusable. */
export function pixelPageUrl(raw: string | null | undefined): string | null {
  if (!raw || raw.length > 2000) return null
  try {
    const u = new URL(raw)
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null
    for (const key of [...u.searchParams.keys()]) {
      if (!KEPT_URL_PARAMS.test(key)) u.searchParams.delete(key)
    }
    u.hash = ''
    u.username = ''
    u.password = ''
    return u.toString()
  } catch {
    return null
  }
}

// First-party Meta cookies, set by our own `/api/px` so Safari's 7-day cap on script cookies
// does not apply. Format: `fb.<subdomain index>.<creation ms>.<random or fbclid>`.

export const FBP_COOKIE = '_fbp'
export const FBC_COOKIE = '_fbc'
/** 390 days, Meta's own lifetime for these cookies. */
export const FB_COOKIE_MAX_AGE = 60 * 60 * 24 * 390

const FBP = /^fb\.[0-2]\.\d{10,13}\.\d{1,20}$/
const FBC = /^fb\.[0-2]\.\d{10,13}\.[A-Za-z0-9_-]{1,500}$/
/** A plausible ad click id (`fbclid`, `gclid`, `gbraid`, `wbraid`). */
const FBCLID = /^[A-Za-z0-9_-]{1,500}$/

/** `_fbp` for a browser that has none: creation time plus a random 10-digit number. */
export function mintFbp(now: Date, random: number): string {
  const n = Math.floor(Math.abs(random) * 1e10) % 1e10
  return `fb.1.${now.getTime()}.${String(n).padStart(10, '0')}`
}

/** `_fbc` from an ad click's `fbclid`, or null when it is not a plausible click id. */
export function fbcFromClick(fbclid: string | null | undefined, now: Date): string | null {
  const id = fbclid?.trim() ?? ''
  return FBCLID.test(id) ? `fb.1.${now.getTime()}.${id}` : null
}

export function isValidFbp(value: string | null | undefined): value is string {
  return typeof value === 'string' && FBP.test(value)
}

export function isValidFbc(value: string | null | undefined): value is string {
  return typeof value === 'string' && FBC.test(value)
}

/** The click id inside an `_fbc`, so a new click with the same id keeps the old cookie. */
export function fbclidOf(fbc: string): string {
  return fbc.split('.').slice(3).join('.')
}

/** When an `_fbc` was made (ms), or null when it is not one. */
export function fbcCreatedAt(fbc: string | null | undefined): number | null {
  return isValidFbc(fbc) ? Number(fbc.split('.')[2]) : null
}

// Ad clicks kept before consent. A shopper from an ad may answer the banner pages later, when
// the `fbclid` has left the URL. The browser keeps the click id, when it was first seen and the
// landing page (campaign tags only, `pixelPageUrl`) in its own storage for 7 days; nothing goes
// to Meta or to us until a yes, and a no clears it (`apps/storefront/src/lib/pixels/ad-click.ts`).

/** localStorage key of the kept ad click. */
export const AD_CLICK_KEY = 'wc_ad_click'
/** How long a kept click waits for consent: Meta's own 7-day click window. */
export const AD_CLICK_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000

export type AdClick = { fbclid: string; at: number; landingUrl: string | null }

/** The ad click in a landing URL, first seen now; null without a plausible `fbclid`. */
export function adClickFrom(href: string, now: Date): AdClick | null {
  let clicked: string | null = null
  try {
    clicked = new URL(href).searchParams.get('fbclid')
  } catch {
    return null
  }
  const id = clicked?.trim() ?? ''
  if (!FBCLID.test(id)) return null
  return { fbclid: id, at: now.getTime(), landingUrl: pixelPageUrl(href) }
}

/** A kept click read back: null when malformed, from the future or older than 7 days. */
export function parseAdClick(raw: string | null | undefined, now: Date): AdClick | null {
  if (!raw || raw.length > 3000) return null
  try {
    const v = JSON.parse(raw) as Partial<AdClick>
    if (typeof v.fbclid !== 'string' || !FBCLID.test(v.fbclid)) return null
    if (typeof v.at !== 'number' || !Number.isInteger(v.at)) return null
    const age = now.getTime() - v.at
    if (age < -60_000 || age > AD_CLICK_MAX_AGE_MS) return null
    const landingUrl = typeof v.landingUrl === 'string' ? pixelPageUrl(v.landingUrl) : null
    return { fbclid: v.fbclid, at: v.at, landingUrl }
  } catch {
    return null
  }
}

/**
 * A Google Ads click kept before consent, the same way as Meta's (`wc_gad_click`): the click id,
 * when it was first seen and the landing page. Only the landing goes to our beacon after a yes to
 * analytics and marketing; nothing goes to Google.
 */
export const GOOGLE_CLICK_KEY = 'wc_gad_click'

export type GoogleClick = { id: string; at: number; landingUrl: string | null }

/** The Google Ads click (`gclid`, `gbraid`, `wbraid`) in a landing URL, first seen now; else null. */
export function googleClickFrom(href: string, now: Date): GoogleClick | null {
  let p: URLSearchParams
  try {
    p = new URL(href).searchParams
  } catch {
    return null
  }
  const id = (p.get('gclid') ?? p.get('gbraid') ?? p.get('wbraid'))?.trim() ?? ''
  if (!FBCLID.test(id)) return null
  return { id, at: now.getTime(), landingUrl: pixelPageUrl(href) }
}

/** A kept Google click read back: null when malformed, from the future or older than 7 days. */
export function parseGoogleClick(raw: string | null | undefined, now: Date): GoogleClick | null {
  if (!raw || raw.length > 3000) return null
  try {
    const v = JSON.parse(raw) as Partial<GoogleClick>
    if (typeof v.id !== 'string' || !FBCLID.test(v.id)) return null
    if (typeof v.at !== 'number' || !Number.isInteger(v.at)) return null
    const age = now.getTime() - v.at
    if (age < -60_000 || age > AD_CLICK_MAX_AGE_MS) return null
    const landingUrl = typeof v.landingUrl === 'string' ? pixelPageUrl(v.landingUrl) : null
    return { id: v.id, at: v.at, landingUrl }
  } catch {
    return null
  }
}

/** The `_fbc` Meta expects for a kept click: its first-seen time, not the moment of consent. */
export function fbcOfAdClick(click: AdClick): string {
  return `fb.1.${click.at}.${click.fbclid}`
}

// Purchase trigger.

export type OrderPurchaseEvent = 'order.placed' | 'order.paid' | 'order.delivered'

/**
 * Whether this order event sends Purchase for a pixel with this trigger.
 * `paid_or_delivered`: prepaid orders when paid, cash on delivery when delivered.
 */
export function purchaseTriggerMatches(
  trigger: PixelPurchaseTrigger,
  event: OrderPurchaseEvent,
  paymentMethod: string | null | undefined,
): boolean {
  if (trigger === 'placed') return event === 'order.placed'
  if (trigger === 'paid') return event === 'order.paid'
  if (trigger === 'delivered') return event === 'order.delivered'
  return paymentMethod === 'cod' ? event === 'order.delivered' : event === 'order.paid'
}

/**
 * The browser sends Purchase only for pixels set to "placed": a paid or delivered server
 * Purchase can come after Meta's 48 h dedup window, and the two would count twice.
 */
export function browserSendsPurchase(trigger: PixelPurchaseTrigger): boolean {
  return trigger === 'placed'
}

/** Paid and delivered can arrive after Meta's 7-day limit: the admin warns. */
export function triggerMayBeTooLate(trigger: PixelPurchaseTrigger): boolean {
  return trigger !== 'placed'
}

// Consent and skips.

/** Pixel events need marketing consent (DPDP opt in), browser and server alike. */
export function hasMarketingConsent(tracking: PixelTracking | null | undefined): boolean {
  return tracking?.consent?.marketing === true
}

/**
 * An order's server Purchase may go to the ad pixels: a yes to marketing on the banner, or the
 * checkout tick "Share this order with our advertising partners" (this order only).
 */
export function maySendOrderPurchase(tracking: PixelTracking | null | undefined): boolean {
  return hasMarketingConsent(tracking) || tracking?.orderSharing?.source === 'checkout'
}

/** What the store knows about the buyer of an order placed without their browser. */
export type NoBrowserOrderFacts = {
  /** Settings → Customer privacy → who sees the banner. */
  bannerRegions: BannerRegions
  /** The buyer's country (shipping address, else billing), ISO alpha-2; null when unknown. */
  country: string | null | undefined
  /** The buyer said no to marketing before (a saved banner answer, or an earlier order's). */
  saidNo: boolean
}

/**
 * Whether an order placed without the buyer's browser (staff draft orders typed in from a phone
 * or WhatsApp order, API orders) may send its server Purchase. There is no banner answer to read,
 * so Shopify's regions model decides, as it does for a visitor who never opened the banner: a
 * buyer from a country that does not require consent counts as opted in (`IMPLIED_CONSENT`) when
 * the store asks only where consent is required. A store that asks everyone, a buyer in a region
 * requiring consent (EU, EEA, UK, CH), an unknown country, or a buyer who said no before: skipped.
 */
export function impliedOrderConsent(f: NoBrowserOrderFacts): boolean {
  if (f.bannerRegions !== 'consent_required' || f.saidNo) return false
  const country = f.country?.trim()
  return !!country && !consentRequiredIn(country)
}

/**
 * Orders that are no new sale, so Meta never hears of a Purchase (`no-sale.ts`): marked as a
 * replacement, paid in full with store credit, or placed by staff.
 */
export const NO_SALE_REASONS = ['replacement', 'store_credit', 'staff_order'] as const
export type NoSaleReason = (typeof NO_SALE_REASONS)[number]

/** Every reason the Event log can show. */
export type LoggedSkipReason = PixelSkipReason | NoSaleReason

export function isNoSaleReason(value: string | null | undefined): value is NoSaleReason {
  return (NO_SALE_REASONS as readonly string[]).includes(value ?? '')
}

export type PurchaseOrderFacts = {
  isTest: boolean
  importedFrom: string | null
  /** Why the order is no new sale (`noSaleReason`); null or left out when it is one. */
  noSale?: NoSaleReason | null | undefined
  tracking: PixelTracking | null
  placedAt: Date
  /**
   * For an order without tracking (no browser at checkout): `impliedOrderConsent` for its buyer.
   * Ignored when the order has tracking: the banner answer it carries decides.
   */
  impliedConsent?: boolean | undefined
}

/**
 * Why an order's server Purchase is not sent, or null to send it. Test orders (gateway test
 * keys), imported orders and orders that are no new sale never count; an order without collector tracking is skipped unless
 * its buyer counts as opted in by region (`impliedOrderConsent`); an order without marketing
 * consent is skipped; Meta refuses events older than 7 days.
 */
export function purchaseSkipReason(o: PurchaseOrderFacts, now: Date): LoggedSkipReason | null {
  if (o.isTest) return 'test_order'
  if (o.importedFrom) return 'imported'
  if (o.noSale) return o.noSale
  if (!o.tracking && !o.impliedConsent) return 'no_tracking'
  if (o.tracking && !maySendOrderPurchase(o.tracking)) return 'no_consent'
  if (now.getTime() - o.placedAt.getTime() > META_MAX_EVENT_AGE_MS) return 'too_old'
  return null
}
