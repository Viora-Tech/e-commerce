/**
 * Whether a shared cache (Cloudflare, a CDN) may keep a storefront page, and for how long. Pure:
 * `proxy.ts` asks once per request, before the page renders.
 *
 * Only a plain page view whose HTML is the same for every visitor qualifies. Cookies decide it:
 * a cookie in `EDGE_BYPASS_COOKIES` changes what the server draws (the cart, the account, the
 * saved market, light or dark, recently viewed, a preview, a test arm), so
 * its pages stay private, and Cloudflare's "Store pages" rule must skip its cache for the same
 * list (a CDN keys by URL only and answers a hit before the origin is asked). The analytics,
 * attribution and checkout cookies a visitor picks up on the first page (`NEUTRAL_COOKIES`:
 * the visitor id, the session, the landing, the referral...) never change a catalogue page, so a
 * returning visitor still gets the cached copy. Any other `wc_*` cookie is private until it is
 * sorted into one of the two lists (`edge-cache.test.ts` checks every `wc_` name in the code).
 * Cart, checkout, account, actions and API routes never qualify, and neither does a client-side
 * navigation (`RSC: 1`), which the CDN cannot key apart.
 *
 * The page carries the CSP nonce it was rendered with, and a CDN hands that page (and its
 * header) to the next visitor too. Fine: an attacker reading a cached nonce would also need to
 * get markup into that same cached page, which any store write replaces with a fresh render.
 */

import { isShopifyJsonPath } from './shopify-json/paths'

/** Pages that show the same thing to every visitor without cookies. */
const SHARED_PAGES = [
  /^\/$/,
  /^\/products\/[^/]+\/?$/,
  /^\/collections(\/[^/]+)?\/?$/,
  /^\/pages\/[^/]+\/?$/,
  /^\/blogs\/[^/]+(\/[^/]+)?\/?$/,
  /^\/policies\/[^/]+\/?$/,
  /^\/search\/?$/,
]

/** The longest a shared cache may serve a page past its TTL while it refetches. */
const MAX_STALE_SECONDS = 3600

/**
 * Cookies whose value changes a catalogue page's HTML: a request carrying one is never served
 * from, nor stored in, a shared cache. Cloudflare's "Store pages" rule lists exactly these
 * (docs/handoff/changes/2026-12-18-returning-visitor-cache.md); add a name here and there together.
 */
export const EDGE_BYPASS_COOKIES = [
  // Cart count, the theme's `cart` object (`cart-cookie.ts`), and the merchant's cart preview.
  'wc_cart',
  'wc_cart_preview',
  // Signed in (`customer-session.ts`), and staff shopping as a customer.
  'wc_customer',
  'wc_staff_as',
  // The saved market draws prices and language on plain URLs (`markets.ts`).
  'wc_market',
  // The store password's pass (`storefront-gate.ts`): without it the password page.
  'wc_access',
  // Theme preview, the editor's re-render, the plain HTML and Hono opt-outs, the portal's theme.
  'wc_theme_preview',
  'wc_rerender',
  'wc_plain',
  'wc_hono',
  'wc_portal_theme',
  // In a running experiment or A/B rollout (`visitor-cookie.ts` AB_COOKIE).
  'wc_ab',
  // Light or dark (`theme-mode.ts`), and the "Recently viewed" products drawn on the server.
  'theme',
  'recently_viewed',
] as const

/**
 * Our cookies that never change what a catalogue page shows: analytics and attribution (read by
 * the beacon and at checkout, and the visitor id only with `wc_ab` set), referrals (read when an
 * order is placed), chat (read by its own routes), checkout and sign-in steps (their own pages).
 */
export const NEUTRAL_COOKIES = [
  // The cookie banner's answer: a shared page is drawn without it and the browser applies it
  // (`consent-cookie.ts` `storedConsentOf`, the proxy's `x-consent-pending`).
  'wc_consent',
  'wc_vid',
  'wc_ses',
  'wc_attr',
  'wc_mk',
  'wc_lk',
  'wc_ad_click',
  'wc_px_atc',
  'wc_px_purchases',
  'wc_ref',
  'wc_lref',
  'wc_chat',
  'wc_checkout',
  'wc_ckd',
  'wc_buy_now',
  'wc_ov',
  'wc_login_b',
  'wc_oauth',
  'wc_link',
  'wc_pk',
  'wc_tc',
  'wc_1tap',
  // A refused plain cart post's reason, read by the theme shim in the browser (a minute).
  'wc_cart_refused',
  // The "Return or claim" page's order proof and its sent code (`returns-access.ts`).
  'wc_ra',
  'wc_rp',
] as const

const BYPASS = new Set<string>(EDGE_BYPASS_COOKIES)
const NEUTRAL = new Set<string>(NEUTRAL_COOKIES)

/** A catalogue or content page: the same for every visitor without cookies. */
export function isSharedPage(pathname: string): boolean {
  // Shopify's JSON (`/products/<h>.json`) sets its own public cache and is never warmed as a page.
  if (isShopifyJsonPath(pathname)) return false
  return SHARED_PAGES.some((re) => re.test(pathname))
}

/** True for a cookie that may change what a page shows: the bypass list, or an unsorted `wc_*`. */
export function isPersonalCookie(name: string): boolean {
  if (BYPASS.has(name)) return true
  if (NEUTRAL.has(name)) return false
  return name.startsWith('wc_')
}

export type EdgeCacheInput = {
  method: string
  pathname: string
  cookieNames: readonly string[]
  /** The `RSC` request header is set: a client-side navigation's payload, not a page. */
  rsc: boolean
  /** A theme preview, the password page or a form result: never shared. */
  personal: boolean
  /** Seconds a shared cache may keep the page (`STOREFRONT_EDGE_TTL`); 0 turns this off. */
  ttlSeconds: number
}

/** The `Cache-Control` to send, or null to leave the page private (Next's default). */
export function edgeCacheControl(input: EdgeCacheInput): string | null {
  if (input.ttlSeconds <= 0) return null
  if (input.method !== 'GET' && input.method !== 'HEAD') return null
  if (input.rsc || input.personal) return null
  if (input.cookieNames.some(isPersonalCookie)) return null
  if (!isSharedPage(input.pathname)) return null
  // Browsers always ask again (max-age=0); a shared cache keeps it for the TTL and may serve it
  // a while longer while it fetches a fresh one (ten TTLs, at most an hour: with a long TTL the
  // worker's purge keeps it fresh, and the stale window only covers a purge that failed).
  const stale = Math.min(input.ttlSeconds * 10, MAX_STALE_SECONDS)
  return `public, max-age=0, s-maxage=${input.ttlSeconds}, stale-while-revalidate=${stale}`
}
