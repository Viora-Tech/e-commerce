/** SOURCE OF TRUTH: which orders count as Meta ad sales — WHAT: `classifyAdOrder` (sale, pending or left out, and the money after refunds) and `matchCampaign` (the ad click's utm tags → a Meta campaign, ad set, ad) / WHY: the owner's 23 Dec rules: a click within 7 days, COD only once delivered, refunds off, cancelled and RTO never */
import { AD_CLICK_WINDOW_MS } from '../marketing/ad-click'

/** A click a minute after the order still counts (clocks on phones and servers drift). */
const CLOCK_SKEW_MS = 60_000

/** One order with a Meta ad click, as `loadAdOrders` reads it. */
export type AdOrderRow = {
  id: string
  number: number
  placedAt: Date
  totalPaise: number
  /** "Mark as replacement": the replaced order's money inside this total, already counted there. */
  carriedOverPaise: number | null
  /** Processed and manual refunds, in paise. */
  refundedPaise: number
  paymentMethod: string | null
  status: string
  paymentStatus: string
  fulfillmentStatus: string
  checkoutPaidAt: Date | null
  deliveredAt: Date | null
  /** A parcel of it came back to us (courier status `rto`). */
  rto: boolean
  clickedAt: Date
  campaign: string | null
  adSet: string | null
  ad: string | null
  customerName: string | null
}

export type AdOrderState = 'sale' | 'pending' | 'excluded'
export type ExcludedReason = 'cancelled' | 'rto' | 'outside_window' | 'refunded'

export type ClassifiedAdOrder = {
  state: AdOrderState
  /** Why it is left out, when it is. */
  reason: ExcludedReason | null
  /** What it adds to "Sales from ads": the total less refunds and replaced money; 0 unless a sale. */
  netPaise: number
  /** What it will add once paid or delivered (pending orders), else 0. */
  pendingPaise: number
}

const PAID = new Set(['paid', 'partially_refunded', 'refunded'])
const PREPAID_PAID = new Set([...PAID, 'partially_paid'])

/** The order's own money, less a replaced order's share and every refund. */
const netOf = (o: AdOrderRow) =>
  Math.max(0, o.totalPaise - (o.carriedOverPaise ?? 0) - o.refundedPaise)

/**
 * Where one order stands. Left out: cancelled, sent back (RTO), fully refunded, or placed more
 * than 7 days after the ad click (or before it). Cash on delivery is pending until it is
 * delivered or paid; a prepaid order is a sale once paid.
 */
export function classifyAdOrder(o: AdOrderRow): ClassifiedAdOrder {
  const out = (reason: ExcludedReason): ClassifiedAdOrder => ({
    state: 'excluded',
    reason,
    netPaise: 0,
    pendingPaise: 0,
  })
  const age = o.placedAt.getTime() - o.clickedAt.getTime()
  if (age < -CLOCK_SKEW_MS || age > AD_CLICK_WINDOW_MS) return out('outside_window')
  if (o.status === 'cancelled') return out('cancelled')
  if (o.rto) return out('rto')
  const net = netOf(o)
  const cod = o.paymentMethod === 'cod'
  const done = cod
    ? PAID.has(o.paymentStatus) || o.fulfillmentStatus === 'delivered' || o.deliveredAt !== null
    : o.checkoutPaidAt !== null || PREPAID_PAID.has(o.paymentStatus)
  if (!done) return { state: 'pending', reason: null, netPaise: 0, pendingPaise: net }
  if (net <= 0) return out('refunded')
  return { state: 'sale', reason: null, netPaise: net, pendingPaise: 0 }
}

/** The Meta ids and names an ad click's tags may name. */
export type AdNames = {
  campaigns: { id: string; name: string }[]
  adsets: { id: string; name: string; campaignId: string }[]
  ads: { id: string; name: string; adsetId: string; campaignId: string }[]
}

export type AdMatch = { campaignId: string | null; adsetId: string | null; adId: string | null }

const norm = (v: string | null | undefined) => (v ?? '').trim().toLowerCase()

/**
 * The Meta campaign, ad set and ad an order's click came from. The ad's link tags carry them
 * (`utm_campaign`, `utm_term`, `utm_content`), as ids (`{{campaign.id}}`) or names
 * (`{{campaign.name}}`); the ad decides first, since its id names its ad set and campaign.
 */
export function matchCampaign(
  click: { campaign: string | null; adSet: string | null; ad: string | null },
  names: AdNames,
): AdMatch {
  const find = <T extends { id: string; name: string }>(list: T[], tag: string | null) => {
    const raw = (tag ?? '').trim()
    if (!raw) return undefined
    const t = norm(raw)
    return list.find((x) => x.id === raw) ?? list.find((x) => norm(x.name) === t)
  }
  const ad = find(names.ads, click.ad)
  if (ad) return { campaignId: ad.campaignId, adsetId: ad.adsetId, adId: ad.id }
  const adset = find(names.adsets, click.adSet)
  if (adset) return { campaignId: adset.campaignId, adsetId: adset.id, adId: null }
  const campaign = find(names.campaigns, click.campaign)
  return { campaignId: campaign?.id ?? null, adsetId: null, adId: null }
}
