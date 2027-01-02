import { FEED_FILES } from '@/data/product-feed'
import { SEO_FILES } from '@/data/seo'
import { plainKind } from '../plain-html/route'
import { HONO_PREFIX } from '../routing'

/**
 * Which requests the proxy sends to the Rust storefront server (`apps/storefront-rs`), and whether
 * its answer can go to the shopper. Pure; `proxy.ts` asks once per request and the forward route
 * (`app/-x/[storeId]/rs/[[...path]]/route.ts`) judges the answer.
 *
 * Side by side with Next, like the Hono product page (`lib/hono-island`): only the SEO files,
 * Shopify's JSON and the product feeds, only while `STOREFRONT_RS_URL` is set, in every market
 * (Rust reads the market from `x-market-id` and limits listings to its catalog, as `inStore`
 * does), and anything Rust cannot answer well (an error, a timeout, a 404, an unexpected status)
 * is answered by Next's own route through the signed hand-back.
 */

/** What the Rust server answers in `x-storefront-render`; the forward route sets `next` on fallback. */
export const RUST_RENDER = 'rust'
export const NEXT_RENDER = 'next'

/** Why Next answered a request meant for Rust (on the fallback answer, next to `x-storefront-render`). */
export const RUST_FALLBACK_HEADER = 'x-rust-fallback'
/** On a page `STOREFRONT_RS_PAGES` sends to Rust (`RS_PAGE_HEADER` in storefront-rs). */
export const RUST_PAGE_HEADER = 'x-rs-page'

/** Shopify's JSON paths Rust answers (not `.md` or `/collections/<h>.json`: Rust has no copy yet). */
const RUST_JSON = [
  /^\/products\.json$/,
  /^\/collections\.json$/,
  /^\/collections\/[^/]+\/products\.json$/,
  /^\/products\/[^/]+\.(json|js)$/,
  /^\/recommendations\/products\.json$/,
]

/** The paths Rust answers. */
export function isRustPath(pathname: string): boolean {
  if ((SEO_FILES as readonly string[]).includes(pathname)) return true
  if ((FEED_FILES as readonly string[]).includes(pathname)) return true
  return RUST_JSON.some((p) => p.test(pathname))
}

export type RustRouteInput = {
  /** `STOREFRONT_RS_URL`; unset turns Rust off everywhere. */
  serviceUrl: string | null
  method: string
  pathname: string
  searchParams: URLSearchParams
  /** A client-side navigation's payload (`RSC: 1`): only Next can answer it. */
  rsc: boolean
  /** A theme preview, the password page, a form result or a referral landing. */
  personal: boolean
  /** This request was handed back to Next (`PLAIN_SKIP_HEADER` verified). */
  handedBack: boolean
  /** The breaker is open after repeated failures. */
  resting: boolean
  /** `STOREFRONT_RS_PAGES`: page kinds Rust draws (empty: pages stay on Next). */
  pageKinds?: ReadonlySet<string>
  /**
   * The market's subfolder (`/en-us`). Pages go to Rust there too: it draws them in the market
   * (an imported theme's links moved under the subfolder) or hands them back with its reason.
   */
  marketPrefix?: string
}

/**
 * Whether this is a page Rust is asked to draw (`STOREFRONT_RS_PAGES`). Rust answers 404 with
 * `x-plain-skip-reason` for anything it cannot draw whole (an own section, an app embed, a
 * cart with lines in a subfolder market...), and the forward route then hands the request to
 * Next's React page.
 */
export function isRustPage(pathname: string, kinds: ReadonlySet<string> | undefined): boolean {
  if (!kinds || kinds.size === 0) return false
  const kind = rustPageKind(pathname)
  return kind !== null && kinds.has(kind)
}

/**
 * `/search`, `/cart`, `/help`, `/account`, `/reviews/unsubscribe` and `/track-order`: Next's own pages, which only Rust draws without React (no plain
 * kind). Exact paths, as Rust's `kind_of` reads them (`/cart/` is not its cart page). Rust draws
 * the Help page on a Blocks theme only and hands it back elsewhere (`help:liquid`). `/account`
 * (the signed-in Orders page) it draws on a Blocks theme for the `wc_customer` session's shopper
 * (private, never kept) and hands back the rest (`account:signed-out`, `account:liquid`,
 * `account:buy-again`...).
 */
const OWN_RUST_PAGES: ReadonlyMap<string, string> = new Map([
  ['/search', 'search'],
  ['/cart', 'cart'],
  ['/help', 'help'],
  ['/account', 'account'],
  // The account's read-only Store credit page (`render/account/store_credit.rs`).
  ['/account/store-credit', 'account-store-credit'],
  ['/account/addresses', 'account-addresses'],
  // The Loyalty points page for a shopper outside the program (`render/account/points.rs`).
  ['/account/points', 'account-points'],
  // The Profile page while it has no Security card (`render/account/profile.rs`).
  ['/account/profile', 'account-profile'],
  // "Your data": data requests and account deletion (`render/account/privacy.rs`).
  ['/account/privacy', 'account-privacy'],
  // Stop review emails (`?t=<token>`) and the guest order lookup (signed in: Next's).
  ['/reviews/unsubscribe', 'review-emails'],
  ['/track-order', 'track'],
])

/**
 * The `STOREFRONT_RS_PAGES` name of a page: the plain path's kinds (`plainKind`), plus `search`,
 * `cart`, `help`, `account`, the emailed-link pages, `thank-you` and `invoice`. Next's plain HTML route draws none of them, so they stay out of `plainKind`
 * (the store's Storefront speed switch never sends them there); Rust draws them or hands them back.
 */
export function rustPageKind(pathname: string): string | null {
  return plainKind(pathname) ?? OWN_RUST_PAGES.get(pathname) ?? tokenPageKind(pathname)
}

/**
 * The emailed-link pages, one token segment after a fixed start (`TokenPage::of` in
 * storefront-rs `render/token_pages.rs`): `cod`, `newsletter`, `unsubscribe`. Their buttons post
 * to the plain `/theme-actions/<name>` endpoints. Rust draws them on a Blocks theme only. Also
 * `thank-you`, the order confirmation page (its `?t=` is already a `wc_ov` cookie: `orderTokenMove`),
 * and `account-order`, the account's order page, and the signed `invoice` and `balance` links.
 */
const TOKEN_RUST_PAGES: readonly (readonly [RegExp, string])[] = [
  [/^\/cod\/[^/]+$/, 'cod'],
  [/^\/newsletter\/confirm\/[^/]+$/, 'newsletter'],
  [/^\/unsubscribe\/[^/]+$/, 'unsubscribe'],
  // The order confirmation page of a placed order's number (`render/thank_you/`): private and
  // answered no-store; a draft's `D57` and every state with a form stay Next's.
  [/^\/checkout\/thank-you\/[1-9]\d{0,8}$/, 'thank-you'],
  // One of the signed-in shopper's orders (`render/account/order.rs`): private, answered
  // no-store; another shopper's order and every part with a form stay Next's
  // (`account-order:*`). No leading zero: Next reads `0012` as 12, Rust leaves it.
  [/^\/account\/orders\/[1-9]\d{0,8}$/, 'account-order'],
  // The order's return, exchange and warranty claim forms (`render/account/forms.rs`): the same
  // rules; a closed window, a shopper closed to claims and every other request page stay Next's
  // (`account-return:*`, `account-exchange:*`, `account-warranty:*`).
  [/^\/account\/orders\/[1-9]\d{0,8}\/return$/, 'account-return'],
  [/^\/account\/orders\/[1-9]\d{0,8}\/exchange$/, 'account-exchange'],
  [/^\/account\/orders\/[1-9]\d{0,8}\/warranty$/, 'account-warranty'],
  // One exchange or claim of the order (`render/account/request.rs`): the same rules; a claim with
  // the shop's unread messages (opening it marks them read) stays Next's (`account-request:*`).
  [/^\/account\/orders\/[1-9]\d{0,8}\/requests\/[1-9]\d{0,8}$/, 'account-request'],
  // A draft invoice's signed link (`render/thank_you/invoice.rs`): Rust draws the expired link's
  // page and sends a paid invoice to its order; a payable invoice (the Pay button) stays Next's.
  [/^\/checkout\/invoice\/[^/]+$/, 'invoice'],
  // A pre-order's "pay your balance" link (`render/thank_you/invoice.rs`): the same two answers;
  // a balance still owed (the Pay button) stays Next's.
  [/^\/checkout\/balance\/[^/]+$/, 'balance'],
]

function tokenPageKind(pathname: string): string | null {
  return TOKEN_RUST_PAGES.find(([p]) => p.test(pathname))?.[1] ?? null
}

/** Whether this request goes to the Rust server. */
export function wantsRust(input: RustRouteInput): boolean {
  if (!input.serviceUrl || input.handedBack || input.resting) return false
  if (input.method !== 'GET' && input.method !== 'HEAD') return false
  if (input.rsc || input.personal) return false
  // A section rendering request is a theme section, never one of these files.
  if (input.searchParams.has('section_id') || input.searchParams.has('sections')) return false
  if (isRustPath(input.pathname)) return true
  return isRustPage(input.pathname, input.pageKinds)
}

/** The internal path the proxy rewrites a Rust request to (under the Hono prefix: never public). */
export function rustPath(storeId: string, pathname: string): string {
  return `${HONO_PREFIX}/${storeId}/rs${pathname}`
}

/** What came back from Rust, as far as the fallback decision needs it. */
export type RustAnswer =
  | { status: number; render: string | null; skip?: string | null }
  | { error: 'timeout' | 'unreachable' }

/** Use Rust's answer, or why Next answers instead (sent as `x-rust-fallback`). */
export type RustVerdict = { use: true } | { use: false; reason: string; failure: boolean }

/**
 * Rust's answer goes to the shopper when it says it drew it (`x-storefront-render: rust`) and the
 * status is 2xx or a redirect. A 404 falls back without counting as a failure: Rust also says
 * 404 for a path it does not know, and Next's own route has the final word on what is missing.
 * Errors, timeouts and anything else count toward the breaker.
 */
export function rustVerdict(answer: RustAnswer): RustVerdict {
  if ('error' in answer) return { use: false, reason: answer.error, failure: true }
  // Rust's skip reason (`x-plain-skip-reason`: own-section, app-embed...) shows in `x-rust-fallback`.
  if (answer.status === 404) {
    const skip = answer.skip?.replace(/[^\w:.-]/g, '').slice(0, 80)
    return { use: false, reason: skip ? `skip:${skip}` : 'not-found', failure: false }
  }
  // Rust's own rate limit: the visitor gets its 429; Rust is fine, so this never trips the breaker.
  if (answer.status === 429 && answer.render === RUST_RENDER) return { use: true }
  if (answer.status < 200 || answer.status >= 400) {
    return { use: false, reason: `status-${answer.status}`, failure: true }
  }
  if (answer.render !== RUST_RENDER) return { use: false, reason: 'not-rust', failure: true }
  return { use: true }
}
