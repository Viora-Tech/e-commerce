/** SOURCE OF TRUTH: the Meta or Google ad click beside a visit's source — WHAT: which landing URL is certainly a Meta ad (`metaAdClickOf`) or a Google Ads click (`googleAdClickOf`), the click kept in the browser as the beacon sends it (`readKeptLanding`), and which click a cart or order keeps (the newest, 7 days) / WHY: the owner's rule is "Meta brought the sale when someone clicked the ad and bought it"; a later Google or direct visit replaces the last-visit source, so the click is stored beside it. Ad views never count: only a landing URL makes one */
import { AD_CLICK_MAX_AGE_MS, pixelPageUrl } from '../pixels/client'

/**
 * One click on a Meta ad (`paid_social`) or a Google ad (`paid_search`), kept in
 * `cart.attribution.adClick` and `order.attribution.adClick`. The newest click of either wins.
 * Written only with a yes on the consent banner.
 */
export type AdClickTouch = {
  channel: 'paid_social' | 'paid_search'
  /**
   * Where the ad ran: Meta's `site_source_name` (fb, ig, an for Audience Network, msg, th), or
   * `google` for a Google Ads click.
   */
  source?: string | undefined
  campaign?: string | undefined
  ad?: string | undefined
  adSet?: string | undefined
  /** ISO time of the click. */
  at: string
  /**
   * `contact`: the click was on another browser's cart with the same email or phone (Instagram's
   * own browser, then Chrome), not in the browser that ordered.
   */
  matchedBy?: 'contact' | undefined
}

/** A click counts for a purchase made within 7 days of it, Meta's own click window. */
export const AD_CLICK_WINDOW_MS = AD_CLICK_MAX_AGE_MS

/** `utm_source` values of Meta's own placements. */
const META_SOURCES = [
  'fb',
  'ig',
  'an',
  'msg',
  'th',
  'facebook',
  'instagram',
  'messenger',
  'threads',
  'meta',
]
const PAID = ['cpc', 'ppc', 'cpm', 'ads']

/** `utm_source` values a Google Ads link is tagged with. */
export const GOOGLE_ADS_SOURCES = ['google', 'adwords', 'googleads', 'google_ads']
/**
 * Google Ads' own click ids (auto-tagging): `gclid`, and `gbraid` / `wbraid` on iOS app and web
 * traffic. Only Google Ads adds them, so one alone says the visit was an ad click.
 */
export const GOOGLE_CLICK_IDS = ['gclid', 'gbraid', 'wbraid'] as const
/** Every ad click id this file reads, Meta's and Google's. */
const CLICK_IDS = ['fbclid', ...GOOGLE_CLICK_IDS]

/** Short enough that two touches still fit the 4 KB attribution cookie, in any script. */
const NAME_MAX = 80

const name = (v: unknown): string | undefined =>
  typeof v === 'string' && v.trim() ? v.trim().slice(0, NAME_MAX) : undefined

/**
 * The Meta ad a landing URL came from, or null. Only the ad's own paid tags say so
 * (`utm_medium=paid_social` with Meta's source, or with a `fbclid`). A bare `fbclid` is not
 * enough: Facebook adds it to ordinary links in posts and messages too.
 */
export function metaAdClickOf(href: string | null | undefined, at: Date): AdClickTouch | null {
  let p: URLSearchParams
  try {
    p = new URL(href ?? '').searchParams
  } catch {
    return null
  }
  const medium = p.get('utm_medium')?.trim().toLowerCase() ?? ''
  if (!PAID.includes(medium) && !medium.startsWith('paid')) return null
  const source = p.get('utm_source')?.trim().toLowerCase() ?? ''
  if (source ? !META_SOURCES.includes(source) : !p.has('fbclid')) return null
  return {
    channel: 'paid_social',
    source: name(source),
    campaign: name(p.get('utm_campaign')),
    ad: name(p.get('utm_content')),
    adSet: name(p.get('utm_term')),
    at: at.toISOString(),
  }
}

/**
 * The Google ad a landing URL came from, or null: a Google Ads click id (`gclid`, `gbraid`,
 * `wbraid`), or Google's paid tags (`utm_source=google` with `utm_medium=cpc` and the like). A
 * tag the merchant set to another source (an email, a Meta ad) is not Google's.
 */
export function googleAdClickOf(href: string | null | undefined, at: Date): AdClickTouch | null {
  let p: URLSearchParams
  try {
    p = new URL(href ?? '').searchParams
  } catch {
    return null
  }
  const source = p.get('utm_source')?.trim().toLowerCase() ?? ''
  const medium = p.get('utm_medium')?.trim().toLowerCase() ?? ''
  const paid = PAID.includes(medium) || medium.startsWith('paid')
  const clickId = GOOGLE_CLICK_IDS.some((k) => p.get(k)?.trim())
  const google = GOOGLE_ADS_SOURCES.includes(source)
  if (!(google && paid) && !(clickId && (!source || google))) return null
  return {
    channel: 'paid_search',
    source: 'google',
    campaign: name(p.get('utm_campaign')),
    ad: name(p.get('utm_content')),
    adSet: name(p.get('utm_term')),
    at: at.toISOString(),
  }
}

/** The Meta or Google ad a landing URL came from, or null. */
export const adClickOf = (href: string | null | undefined, at: Date): AdClickTouch | null =>
  metaAdClickOf(href, at) ?? googleAdClickOf(href, at)

/** A stored click read back (a cookie, jsonb); null for anything else. */
export function parseAdClickTouch(raw: unknown): AdClickTouch | null {
  if (!raw || typeof raw !== 'object') return null
  const v = raw as Partial<Record<keyof AdClickTouch, unknown>>
  if (typeof v.at !== 'string' || Number.isNaN(new Date(v.at).getTime())) return null
  return {
    // Clicks stored before Google was kept have no other channel: they are Meta's.
    channel: v.channel === 'paid_search' ? 'paid_search' : 'paid_social',
    source: name(v.source),
    campaign: name(v.campaign),
    ad: name(v.ad),
    adSet: name(v.adSet),
    at: new Date(v.at).toISOString(),
    ...(v.matchedBy === 'contact' ? { matchedBy: 'contact' as const } : {}),
  }
}

/** The click, while an order placed at `now` still counts for it. */
export function liveAdClick(
  click: AdClickTouch | null | undefined,
  now: Date,
): AdClickTouch | null {
  if (!click) return null
  const age = now.getTime() - new Date(click.at).getTime()
  return age >= -60_000 && age <= AD_CLICK_WINDOW_MS ? click : null
}

/** The landing page of an ad click kept in the browser until the banner's answer. */
export type KeptLanding = { url: string; at: Date }

/**
 * The kept landing as the beacon sends it (`{ url, at }`, the browser's `wc_ad_click`): on this
 * store's own host, at most 7 days old; anything else is ignored.
 */
export function readKeptLanding(
  raw: unknown,
  storeHost: string | null | undefined,
  now: Date,
): KeptLanding | null {
  if (!raw || typeof raw !== 'object') return null
  const v = raw as { url?: unknown; at?: unknown }
  if (typeof v.url !== 'string' || typeof v.at !== 'number' || !Number.isFinite(v.at)) return null
  const url = pixelPageUrl(v.url)
  if (!url || !storeHost || new URL(url).host !== storeHost.toLowerCase()) return null
  const age = now.getTime() - v.at
  if (age < -60_000 || age > AD_CLICK_WINDOW_MS) return null
  return { url, at: new Date(Math.min(v.at, now.getTime())) }
}

/** The ad click id in a URL (`fbclid`, `gclid`, ...), so the page and the kept landing can be told to be one click. */
function clickIdIn(href: string): string | null {
  try {
    const p = new URL(href).searchParams
    for (const k of CLICK_IDS) {
      const v = p.get(k)
      if (v) return `${k}:${v}`
    }
    return null
  } catch {
    return null
  }
}

const sameAd = (a: AdClickTouch, b: AdClickTouch) =>
  a.channel === b.channel &&
  a.source === b.source &&
  a.campaign === b.campaign &&
  a.ad === b.ad &&
  a.adSet === b.adSet

/**
 * The newest live click among this page, the landing kept in the browser and the one the visitor
 * already had. The same click seen again keeps its first time: by its click id (`fbclid`, `gclid`), or, where the
 * browser could not keep it, the same ad again within `repeatMs` (a reload). Meta and Google
 * clicks compete: the newest one is the order's ad click.
 */
export function newestAdClick(input: {
  href: string
  kept: KeptLanding | null
  previous: AdClickTouch | null | undefined
  now: Date
  repeatMs: number
}): AdClickTouch | null {
  const { href, kept, now } = input
  const before = liveAdClick(input.previous, now)
  const fromKept = kept ? adClickOf(kept.url, kept.at) : null
  const id = clickIdIn(href)
  const isKept = kept !== null && id !== null && clickIdIn(kept.url) === id
  let here = isKept ? null : adClickOf(href, now)
  if (here && before && sameAd(here, before)) {
    const since = now.getTime() - new Date(before.at).getTime()
    if (since < input.repeatMs) here = null
  }
  return (
    [here, fromKept, before]
      .filter((c): c is AdClickTouch => c !== null)
      .sort((a, b) => b.at.localeCompare(a.at))[0] ?? null
  )
}
