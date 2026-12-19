/**
 * The Meta ad click (`fbclid`) kept in the browser until the shopper answers the banner, and a
 * Google Ads click (`gclid`, `gbraid`, `wbraid`) beside it (landing page only, no cookie).
 *
 * A shopper from an ad often accepts the banner on a later page, when the `fbclid` has left
 * the URL; without this the click was lost and Meta could not tie the sale to the ad. On the
 * first page with a click id we keep only that id, when it was first seen and the landing page
 * (campaign tags only), in this browser's own storage for 7 days. Nothing goes to Meta or to
 * our server with it before a yes; a no deletes it. After a yes, `applyAdClickCookie` writes the
 * `_fbc` cookie from it (with the first-seen time, as Meta expects), so the browser pixel and
 * our `/api/px` (the Conversions API copy) both carry it.
 */
import {
  AD_CLICK_KEY,
  AD_CLICK_MAX_AGE_MS,
  type AdClick,
  adClickFrom,
  FBC_COOKIE,
  fbcCreatedAt,
  fbclidOf,
  fbcOfAdClick,
  GOOGLE_CLICK_KEY,
  type GoogleClick,
  googleClickFrom,
  parseAdClick,
  parseGoogleClick,
} from '@commerce/core/pixels'

function storage(): Storage | null {
  try {
    return window.localStorage
  } catch {
    return null
  }
}

/** Keep the ad click in this page's URL, if any. A click already kept keeps its first-seen time. */
export function rememberAdClick(href: string, now: Date = new Date()): void {
  rememberGoogleClick(href, now)
  const click = adClickFrom(href, now)
  const s = storage()
  if (!click || !s) return
  try {
    const kept = parseAdClick(s.getItem(AD_CLICK_KEY), now)
    if (kept?.fbclid === click.fbclid) return
    s.setItem(AD_CLICK_KEY, JSON.stringify(click))
  } catch {
    // Storage full or blocked: the click is simply not kept.
  }
}

/** The kept click, or null; an expired or broken one is removed. */
export function keptAdClick(now: Date = new Date()): AdClick | null {
  const s = storage()
  if (!s) return null
  try {
    const raw = s.getItem(AD_CLICK_KEY)
    const click = parseAdClick(raw, now)
    if (raw && !click) s.removeItem(AD_CLICK_KEY)
    return click
  } catch {
    return null
  }
}

/**
 * Keep a Google Ads click (`gclid`, `gbraid`, `wbraid`) the same way, under its own key: only its
 * landing page goes to our beacon after a yes, so the order can say Google Ads. Nothing goes to
 * Google from here.
 */
function rememberGoogleClick(href: string, now: Date): void {
  const click = googleClickFrom(href, now)
  const s = storage()
  if (!click || !s) return
  try {
    const kept = parseGoogleClick(s.getItem(GOOGLE_CLICK_KEY), now)
    if (kept?.id === click.id) return
    s.setItem(GOOGLE_CLICK_KEY, JSON.stringify(click))
  } catch {
    // Storage full or blocked: the click is simply not kept.
  }
}

/** The kept Google Ads click, or null; an expired or broken one is removed. */
export function keptGoogleClick(now: Date = new Date()): GoogleClick | null {
  const s = storage()
  if (!s) return null
  try {
    const raw = s.getItem(GOOGLE_CLICK_KEY)
    const click = parseGoogleClick(raw, now)
    if (raw && !click) s.removeItem(GOOGLE_CLICK_KEY)
    return click
  } catch {
    return null
  }
}

/** A no to marketing: the kept clicks go, Meta's and Google's. */
export function forgetAdClick(): void {
  try {
    storage()?.removeItem(AD_CLICK_KEY)
    storage()?.removeItem(GOOGLE_CLICK_KEY)
  } catch {
    // Nothing kept, or storage blocked.
  }
}

function readCookie(name: string): string | null {
  const hit = document.cookie.split('; ').find((c) => c.startsWith(`${name}=`))
  return hit ? decodeURIComponent(hit.slice(name.length + 1)) : null
}

/**
 * After a yes to marketing: the `_fbc` for the kept click, unless the browser already has one
 * for the same click or a newer one. Call before the pixels are initialised. The cookie lasts
 * what is left of the 7 days; `/api/px` keeps a longer first-party copy once it sees a new one.
 */
export function applyAdClickCookie(now: Date = new Date()): void {
  const click = keptAdClick(now)
  if (!click) return
  const current = readCookie(FBC_COOKIE)
  if (current) {
    const madeAt = fbcCreatedAt(current)
    if (fbclidOf(current) === click.fbclid || (madeAt !== null && madeAt >= click.at)) return
  }
  const left = Math.floor((click.at + AD_CLICK_MAX_AGE_MS - now.getTime()) / 1000)
  if (left <= 0) return
  const secure = window.location.protocol === 'https:' ? '; secure' : ''
  // biome-ignore lint/suspicious/noDocumentCookie: Meta's own first-party cookie; the Cookie Store API is not in Safari or Firefox.
  document.cookie = `${FBC_COOKIE}=${fbcOfAdClick(click)}; path=/; max-age=${left}; samesite=lax${secure}`
}
