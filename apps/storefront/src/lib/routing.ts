import { indexNowKeyFromPath } from '@commerce/core/indexnow'
import { CART_FRAME_PATH } from './cart-frame'
import { CONTRACT_PREFIX, contractInternalPath } from './contract-routing'
import { FORM_PREFIX, formInternalPath } from './form-routing'
import { CHAT_FRAME_PATH } from './inbox-frame'
import {
  PORTAL_BASE_HEADER,
  PORTAL_PREFIX,
  portalInternalPath,
  portalPathRest,
} from './portal-routing'
import { RECAP_PREFIX, recapInternalPath } from './recap-routing'
import { shopifyJsonPath } from './shopify-json/paths'

/**
 * Internal route segment every store page lives under. Never appears in a
 * public URL: the proxy rewrites `host/path` to `/-s/<storeId>/path`, and
 * refuses requests that arrive with the prefix already present.
 */
export const INTERNAL_PREFIX = '/-s'
/** Internal segment for the storefront password page, served in place of any page while locked. */
export const PASSWORD_PREFIX = '/-p'
/** Internal segment for the platform login domain (`ACCOUNTS_URL`): provider sign-in and callbacks. */
export const ACCOUNTS_PREFIX = '/-a'
/** Internal segment for a page sent as plain HTML (`lib/plain-html`), with no React runtime. */
export const PLAIN_PREFIX = '/-h'
/** Internal segment for the Inbox chat frame a plain HTML page opens (`lib/inbox-frame.ts`). */
const CHAT_FRAME_PREFIX = '/-c'
/** Internal segment for the Cart drawer frame a page with no React opens (`lib/cart-frame.ts`). */
const CART_FRAME_PREFIX = '/-d'
/** Internal segment for a product page forwarded to the Bun + Hono service (`lib/hono-island`). */
export const HONO_PREFIX = '/-x'

const internal = (pathname: string, prefix: string) =>
  pathname === prefix || pathname.startsWith(`${prefix}/`)

type Route =
  | {
      kind: 'rewrite'
      path: string
      /** No store route serves it: the catch-all draws the theme's 404 (`MISSING_ROUTE_HEADER`). */
      missing?: true
    }
  | { kind: 'forbidden' }
  | { kind: 'passthrough' }

/**
 * Set by the proxy on a path no store route serves (`app/-s/[storeId]/[...missing]`), so the
 * theme's 404 renders once per theme version for every such path instead of once per path
 * (`lib/liquid-theme.ts` `requestScope`). Derived: a client never sets it.
 */
export const MISSING_ROUTE_HEADER = 'x-missing-route'

/** The proxy's ticket for this request in the render queue (`lib/render-gate.ts`). Derived. */
export const RENDER_TICKET_HEADER = 'x-render-ticket'

/**
 * The first segment of every route under `app/-s/[storeId]/` (kept in step by `routing.test.ts`,
 * which reads the folder). A path whose first segment is none of these lands in the catch-all.
 */
export const STORE_ROUTE_SEGMENTS: ReadonlySet<string> = new Set([
  'account',
  'blogs',
  'c',
  'cart',
  'cart-preview',
  'checkout',
  'checkout-preview',
  'cod',
  'collections',
  'collections.json',
  'documents',
  'feeds',
  'help',
  'inbox',
  'indexnow',
  'l',
  'llms.txt',
  'newsletter',
  'pages',
  'policies',
  'products',
  'products.json',
  'recap',
  'recommendations',
  'returns',
  'reviews',
  'robots.txt',
  'search',
  'sitemap.xml',
  'theme-actions',
  'theme-assets',
  'track-order',
  'unsubscribe',
  'wishlist',
])

/** A file a scanner hopes was left on the server: dumps, archives, backups, editor swap files. */
const PROBE_FILE = /\.(env|sql|zip|tar|tgz|gz|bz2|7z|rar|bak|orig|old|swp|php\d?|aspx?|jsp|cgi)$/
/** First segments that are always a scan: WordPress, phpMyAdmin, backups, infra files. */
const PROBE_ROOT = /^(wp-.*|xmlrpc\.php|backups?|phpmyadmin|terraform.*|(docker-)?compose\.ya?ml)$/

/**
 * A request for a secret or server file no store has (`/.env.production`, `/backup/db.sql`,
 * `/.git/config`, `/wp-login.php`): answered with a bare 404 before anything renders. A bot
 * asked for ~250 of these in three minutes on 26 Nov 2026, and each one rendered the theme's
 * 404 under its own cache keys until the storefront stalled. Never matches a store URL: handles
 * carry no dot segment and none of these endings, theme asset files are left alone, and
 * `/.well-known/` (app links, security.txt) passes.
 */
export function isProbePath(pathname: string): boolean {
  const segments = pathname.toLowerCase().split('/').filter(Boolean)
  const first = segments[0]
  if (!first) return false
  // Theme files and Next's own paths keep whatever names they were given.
  if (first === 'theme-assets' || first === '_next' || first === 'api') return false
  if (segments.some((s, i) => s.startsWith('.') && !(i === 0 && s === '.well-known'))) return true
  if (PROBE_ROOT.test(first)) return true
  return PROBE_FILE.test(segments[segments.length - 1] ?? '')
}

export function routeForStore(storeId: string, pathname: string): Route {
  if (
    internal(pathname, INTERNAL_PREFIX) ||
    internal(pathname, PASSWORD_PREFIX) ||
    internal(pathname, ACCOUNTS_PREFIX) ||
    internal(pathname, PLAIN_PREFIX) ||
    internal(pathname, CHAT_FRAME_PREFIX) ||
    internal(pathname, CART_FRAME_PREFIX) ||
    internal(pathname, HONO_PREFIX) ||
    internal(pathname, PORTAL_PREFIX) ||
    internal(pathname, CONTRACT_PREFIX) ||
    internal(pathname, RECAP_PREFIX) ||
    internal(pathname, FORM_PREFIX)
  ) {
    return { kind: 'forbidden' }
  }
  if (pathname.startsWith('/_next/') || pathname.startsWith('/api/')) {
    return { kind: 'passthrough' }
  }
  // A scanner's probe (`/.env`, `/backup.sql`): a bare 404, no theme and no database.
  if (isProbePath(pathname)) return { kind: 'forbidden' }
  // The affiliate portal (`lib/portal-routing.ts`): its own app, outside the theme.
  const portal = portalPathRest(pathname)
  if (portal !== null) return { kind: 'rewrite', path: portalInternalPath(storeId, portal) }
  // A company's private contract link (`lib/contract-routing.ts`): outside the theme too.
  const contract = contractInternalPath(storeId, pathname)
  if (contract !== null) return { kind: 'rewrite', path: contract }
  // A customer's private Year recap link (`lib/recap-routing.ts`): outside the theme too.
  const recap = recapInternalPath(storeId, pathname)
  if (recap !== null) return { kind: 'rewrite', path: recap }
  // A form the merchant built (`lib/form-routing.ts`): outside the theme too.
  const form = formInternalPath(storeId, pathname)
  if (form !== null) return { kind: 'rewrite', path: form }
  if (pathname === CHAT_FRAME_PATH)
    return { kind: 'rewrite', path: `${CHAT_FRAME_PREFIX}/${storeId}` }
  if (pathname === CART_FRAME_PATH)
    return { kind: 'rewrite', path: `${CART_FRAME_PREFIX}/${storeId}` }
  // IndexNow's key file, `/<key>.txt` at the site root (`app/-s/[storeId]/indexnow/[key]`).
  const indexNowKey = indexNowKeyFromPath(pathname)
  if (indexNowKey) {
    return { kind: 'rewrite', path: `${INTERNAL_PREFIX}/${storeId}/indexnow/${indexNowKey}` }
  }
  // Shopify's `/products/<h>.json` / `.js` and `/collections/<h>.json` (`lib/shopify-json`).
  const rest = shopifyJsonPath(pathname) ?? (pathname === '/' ? '' : pathname)
  const path = `${INTERNAL_PREFIX}/${storeId}${rest}`
  const first = rest.split('/')[1]
  return first && !STORE_ROUTE_SEGMENTS.has(first)
    ? { kind: 'rewrite', path, missing: true }
    : { kind: 'rewrite', path }
}

/** What the platform login domain serves: provider sign-in and the Truecaller callback. */
const ACCOUNTS_PATHS = /^\/(oauth\/(google|apple|facebook)\/(start|callback)|truecaller\/callback)$/

/** Route a request on the platform login domain. Nothing else is served there. */
export function routeForAccounts(pathname: string): Route {
  if (pathname.startsWith('/_next/')) return { kind: 'passthrough' }
  if (!ACCOUNTS_PATHS.test(pathname)) return { kind: 'forbidden' }
  return { kind: 'rewrite', path: `${ACCOUNTS_PREFIX}${pathname}` }
}

/**
 * A store's primary host when `host` is its branded checkout host (`<subdomain>.<primary>`, security
 * audit D-01 phase B), else null. `subdomain` is `CHECKOUT_SUBDOMAIN`; unset → never a checkout host.
 */
export function checkoutHostname(host: string | null, subdomain: string | null): string | null {
  if (!host || !subdomain) return null
  const prefix = `${subdomain}.`
  return host.startsWith(prefix) && host.length > prefix.length ? host.slice(prefix.length) : null
}

/**
 * Route a request on a store's checkout host: only the `/c/<token>` hand-off entry and the checkout
 * pages are served there; everything else is 404, so theme code has nothing to reach on this origin.
 */
export function routeForCheckoutHost(storeId: string, pathname: string): Route {
  if (pathname.startsWith('/_next/') || pathname.startsWith('/api/')) return { kind: 'passthrough' }
  const allowed =
    pathname === '/c' ||
    pathname.startsWith('/c/') ||
    pathname === '/checkout' ||
    pathname.startsWith('/checkout/')
  if (!allowed) return { kind: 'forbidden' }
  return { kind: 'rewrite', path: `${INTERNAL_PREFIX}/${storeId}${pathname}` }
}

/** Headers the proxy derives. Stripped from every incoming request so a client cannot forge them. */
/**
 * The page path a `?section_id=` page request renders its section on (`lib/section-rendering.ts`).
 * A header, because a route handler reached by a proxy rewrite sees the original URL's query.
 */
export const SECTION_PATH_HEADER = 'x-section-path'

/**
 * The version of the page's copy from before the last sale that this view is answered with
 * (`lib/page-copies.ts`), set by the proxy only.
 */
export const EARLIER_STAMP_HEADER = 'x-earlier-stamp'

export const DERIVED_HEADERS = [
  'x-store-id',
  'x-visitor-country',
  // A page drawn without the visitor's consent region (`lib/consent-cookie.ts`).
  'x-consent-pending',
  'x-theme-preview',
  'x-theme-version',
  // Customize's design-mode frame (`?theme-design-mode=1` with a valid preview, in a frame).
  'x-theme-design-mode',
  'x-form-posted',
  'x-pathname',
  MISSING_ROUTE_HEADER,
  // The render queue ticket (`lib/render-gate.ts`).
  RENDER_TICKET_HEADER,
  EARLIER_STAMP_HEADER,
  'x-listing',
  SECTION_PATH_HEADER,
  // Where the affiliate portal's links start (`lib/portal-routing.ts`).
  PORTAL_BASE_HEADER,
  // The shared-cache answer the proxy chose for a plain HTML page (`lib/plain-html/route.ts`).
  'x-edge-cache-control',
  // Markets (`lib/markets.ts` MARKET_HEADERS).
  'x-market-id',
  'x-market-currency',
  'x-market-locale',
  'x-market-country',
  'x-market-prefix',
  'x-market-countries',
  'x-market-own-countries',
  'x-market-country-currencies',
  'x-market-languages',
] as const

/** A version id from the admin (`?theme-version=`): a uuid, nothing else reaches the header. */
export const THEME_VERSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Cloudflare's edge country, forwarded for region defaults. Absent when not behind Cloudflare. */
export function visitorCountry(headers: Pick<Headers, 'get'>): string | null {
  const c = headers.get('cf-ipcountry')?.trim().toUpperCase()
  return c && /^[A-Z]{2}$/.test(c) ? c : null
}

/** Listing params an imported theme's collection and search pages read; the rest is noise. */
const LISTING_PARAM = /^(filter\.|q$|sort_by$|page$|options\[unavailable_products\]$)/

/**
 * A request's listing params (`filter.*`, `q`, `sort_by`, `page`, and a search form's
 * `options[unavailable_products]`) in a stable order, for an
 * imported theme's collection and search pages and the cache key of their render; empty when
 * there are none. Tracking params never split the cache.
 */
export function listingSearch(params: URLSearchParams): string {
  const kept = [...params].filter(([k, v]) => LISTING_PARAM.test(k) && v.trim() !== '')
  kept.sort(([a, x], [b, y]) => (a === b ? x.localeCompare(y) : a.localeCompare(b)))
  const qs = new URLSearchParams(kept.slice(0, 60)).toString()
  return qs.length <= 2000 ? qs : ''
}

type PrimaryRedirectInput = {
  /** Request hostname, lower case, no port. */
  hostname: string
  /** Request port, empty when none. */
  port: string
  pathname: string
  search: string
  protocol: string
  /** The store's live primary hostname, if any. */
  primaryHostname: string | null
  /** The domain is set to send its visitors to the primary. */
  redirect: boolean
  /** Admin thumbnails and the theme editor load the storefront in a frame. */
  inFrame: boolean
  /** A theme-preview link is being opened. */
  previewing: boolean
  /** Development: keep the request's scheme and port instead of forcing https. */
  dev: boolean
}

/**
 * Where a redirecting domain sends its visitors: the store's primary, unless it is the www/apex
 * twin of a market's own domain (`www.waimers.ae` with the UAE market on `waimers.ae`), which
 * goes to that domain instead, so the shopper stays in their market.
 */
export function redirectHostFor(
  hostname: string,
  primaryHostname: string | null,
  marketHosts: readonly (string | null)[],
): string | null {
  const twin = hostname.startsWith('www.') ? hostname.slice(4) : `www.${hostname}`
  return marketHosts.includes(twin) ? twin : primaryHostname
}

/** Paths that must answer on whichever host they were called on. */
const NEVER_REDIRECT = ['/api/', '/_next/', '/webhooks/']

/**
 * Where a non-primary domain sends its visitor, or null to serve the page.
 * Production always lands on https at the default port; development keeps
 * the scheme and port, so `http://old.test:3100` goes to `http://new.test:3100`.
 */
export function primaryRedirect(input: PrimaryRedirectInput): string | null {
  const primary = input.primaryHostname
  if (!input.redirect || !primary || primary === input.hostname) return null
  if (input.inFrame || input.previewing) return null
  if (NEVER_REDIRECT.some((p) => input.pathname.startsWith(p))) return null
  if (internal(input.pathname, INTERNAL_PREFIX) || internal(input.pathname, PASSWORD_PREFIX)) {
    return null
  }
  const scheme = input.dev ? input.protocol : 'https:'
  const port = input.dev && input.port ? `:${input.port}` : ''
  return `${scheme}//${primary}${port}${input.pathname}${input.search}`
}
