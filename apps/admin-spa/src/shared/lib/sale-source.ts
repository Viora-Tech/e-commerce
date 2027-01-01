import { isGoogleAdsTouch } from '@commerce/core/marketing'
import type { saleSourceContent } from '@/data/sale-source'
import { orderChannel } from './order-channel'

/** The stored touch (`order.attribution`, `cart.attribution`), as the API returns it. */
export type SaleAttribution = {
  channel: string
  source?: string | undefined
  medium?: string | undefined
  campaign?: string | undefined
  referrer?: string | undefined
  landing?: string | undefined
  ref?: string | undefined
  at?: string | undefined
  /** The last Meta or Google ad click of the 7 days before the order, whatever the source is. */
  adClick?: SaleAdClick | undefined
}

/** A Meta or Google ad click kept beside the order's source (core marketing/ad-click.ts). */
type SaleAdClick = {
  /** `paid_search`: a Google Ads click; `paid_social` (or unset, older orders): Meta. */
  channel?: string | undefined
  campaign?: string | undefined
  ad?: string | undefined
  at: string
  matchedBy?: 'contact' | undefined
}

type ClickOnly = Pick<SaleAttribution, 'adClick'>

export type SaleSourceRow = { key: string; label: string; value: string }

type Copy = typeof saleSourceContent

/** "google / cpc", or just the one that is there; null when the visit carried no UTM tags. */
export function sourceMedium(a: SaleAttribution): string | null {
  if (!a.source && !a.medium) return null
  return [a.source ?? '', a.medium ?? ''].filter(Boolean).join(' / ')
}

/**
 * The touch when the visit was recorded. An order whose visit was not can still carry an ad click
 * found by email or phone: it has no channel, so its source stays "not recorded".
 */
export function recordedTouch(
  a: SaleAttribution | ClickOnly | null | undefined,
): SaleAttribution | null {
  return a && 'channel' in a && a.channel ? a : null
}

/** The ad click row's label: "Google Ads click" or "Meta ad click". */
export function adClickLabel(
  a: SaleAttribution | ClickOnly | null | undefined,
  copy: Copy,
): string {
  return a?.adClick?.channel === 'paid_search' ? copy.adClick.googleLabel : copy.adClick.label
}

/**
 * The channel's name for a touch: "Google Ads" for paid search from Google (a `gclid` or
 * google / cpc tags), else the marketing channel (Paid search, Email).
 */
export function saleChannelName(
  touch: { channel: string; source?: string | null | undefined },
  copy: Copy,
): string {
  if (isGoogleAdsTouch(touch)) return copy.googleAds
  return copy.channels[touch.channel as keyof Copy['channels']] ?? touch.channel
}

/** "Waimers Retargeting Dec · New Sales ad · 14 Dec, 7:10 pm", and how it was matched; null for none. */
export function adClickText(
  a: SaleAttribution | ClickOnly | null | undefined,
  copy: Copy,
  when: (at: string) => string,
): string | null {
  const click = a?.adClick
  if (!click) return null
  const names = [click.campaign, click.ad].filter(Boolean)
  return [
    ...(names.length > 0 ? names : [copy.adClick.unnamed]),
    when(click.at),
    ...(click.matchedBy === 'contact' ? [copy.adClick.byContact] : []),
  ].join(' · ')
}

/**
 * The card's rows for a recorded touch, in reading order: the channel always, then only what
 * was recorded (the referring site, UTM source / medium and campaign, the first page, an
 * affiliate's code). The visit time is the component's, as it needs the member's formatter.
 */
export function saleSourceRows(a: SaleAttribution, copy: Copy): SaleSourceRow[] {
  const channel = saleChannelName(a, copy)
  const rows: (SaleSourceRow | null)[] = [
    { key: 'channel', label: copy.channel, value: channel },
    a.referrer ? { key: 'cameFrom', label: copy.cameFrom, value: a.referrer } : null,
    sourceMedium(a)
      ? { key: 'sourceMedium', label: copy.sourceMedium, value: sourceMedium(a) as string }
      : null,
    a.campaign ? { key: 'campaign', label: copy.campaign, value: a.campaign } : null,
    a.landing ? { key: 'landing', label: copy.landing, value: a.landing } : null,
    a.ref ? { key: 'affiliate', label: copy.affiliate, value: a.ref } : null,
  ]
  return rows.filter((r): r is SaleSourceRow => r !== null)
}

/** The few fields of a touch a list row carries (`ListTouch` from the drafts and abandoned lists). */
type SaleTouch = Pick<SaleAttribution, 'channel' | 'source' | 'medium' | 'referrer'>

/**
 * The Source column's word for a touch, as the card would put it: the AI agent or social channel
 * by name (ChatGPT, Instagram), else Google Ads, else the marketing channel (Paid search, Email), else "Not tracked".
 */
export function saleSourceLabel(touch: SaleTouch | null | undefined, copy: Copy): string {
  const via = orderChannel(touch)
  if (via) return via.name
  if (!touch) return copy.channels.untracked
  return saleChannelName(touch, copy)
}
