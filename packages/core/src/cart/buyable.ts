/** SOURCE OF TRUTH: can a shopper buy this now — WHAT: for each variant, whether one unit sells from stock, sells as a pre-order (open, its limit not used up) or cannot be bought, with the price and pre-order terms its cart line would get / WHY: the cart's suggestions and the AI that picks them must offer only what Add to cart accepts (owner, 19 Dec 2026). No rule of its own: the pre-order settings, campaigns, limit and stock rules are `addToCart`'s */
import { homeSellingStock, product, type StoreTx, variant } from '@commerce/db'
import { inArray } from 'drizzle-orm'
import {
  campaignApplies,
  campaignLineIsPreorder,
  type PreorderCampaignTerms,
  preorderUnitPrice,
} from '../preorder/campaigns'
import {
  availableAtLocations,
  campaignsByIds,
  cartPrimaryMarketId,
} from '../preorder/campaigns-service'
import { isLaunched } from '../preorder/launch'
import { type PreorderSettings, resolvePreorderSettings } from '../preorder/settings'
import { type AvailabilityRow, lineAvailable } from './cart-room'

/**
 * The columns `buyStates` reads besides stock. The caller joins `sellableStock` (or
 * `sellableStockForProducts`) for `onHand` and `reserved`, and leaves out variants that are
 * hidden or archived. A variant made from other items needs nothing more: its stock rows mirror
 * what its components can make (migration 0290).
 */
export const buyableColumns = {
  variantId: variant.id,
  pricePaise: variant.pricePaise,
  trackInventory: variant.trackInventory,
  preorderOverride: variant.preorderOverride,
  giftCard: product.isGiftCard,
  launchAt: product.launchAt,
  preorderCampaignId: product.preorderCampaignId,
  preorderEnabled: product.preorderEnabled,
  preorderShipDate: product.preorderShipDate,
  preorderShipsInDays: product.preorderShipsInDays,
  preorderLimit: product.preorderLimit,
  preorderButtonLabel: product.preorderButtonLabel,
  preorderPaymentMode: product.preorderPaymentMode,
  preorderDepositPaise: product.preorderDepositPaise,
  preorderDepositPercent: product.preorderDepositPercent,
  preorderOwn: product.preorderOwn,
}

export type BuyableRow = AvailabilityRow & {
  variantId: string
  pricePaise: number | null
  launchAt: Date | null
  preorderCampaignId: string | null
}

/** How one unit sells now. */
export type BuyState = {
  /** `preorder`: nothing in stock, sold past it. What the product page labels a pre-order. */
  kind: 'stock' | 'preorder'
  /** What the cart line would cost: the campaign's price on a campaign pre-order. */
  pricePaise: number
  /** The cart line is marked a pre-order: also in stock, when the product's own switch is on. */
  linePreorder: boolean
  giftCard: boolean
  settings: PreorderSettings
  campaign: PreorderCampaignTerms | null
}

/**
 * How one unit of this variant sells now, or null when Add to cart would refuse it. `campaign` is
 * the one that applies here; `campaignFree` its own locations' free stock when it names some.
 */
export function buyState(
  r: BuyableRow,
  campaign: PreorderCampaignTerms | null = null,
  campaignFree?: number | undefined,
): BuyState | null {
  if (r.pricePaise === null || !isLaunched(r.launchAt)) return null
  const settings = resolvePreorderSettings(r, r.preorderOverride, campaign)
  const free = Math.max(0, (r.onHand ?? 0) - (r.reserved ?? 0))
  const short = campaignLineIsPreorder({
    tracked: r.trackInventory && !r.giftCard,
    available: settings.enabled ? (campaignFree ?? free) : free,
    quantity: 1,
  })
  if (!short) {
    return {
      kind: 'stock',
      pricePaise: r.pricePaise,
      linePreorder: settings.enabled && !campaign,
      giftCard: r.giftCard,
      settings,
      campaign,
    }
  }
  if (!settings.enabled || lineAvailable(r, campaign) < 1) return null
  return {
    kind: 'preorder',
    pricePaise: preorderUnitPrice(r.pricePaise, campaign),
    linePreorder: true,
    giftCard: r.giftCard,
    settings,
    campaign,
  }
}

/**
 * `buyState` for many variants; one that cannot be bought is not in the map. `marketId` as in
 * `campaignApplies`: null is the primary market, undefined leaves the market out. Reads nothing
 * more for a shop without campaigns or pre-order limits; else one query for the campaigns, one
 * for the limits' home stock, and one per campaign that names its locations.
 */
export async function buyStates(
  tx: StoreTx,
  rows: readonly BuyableRow[],
  marketId?: string | null | undefined,
): Promise<Map<string, BuyState>> {
  const all = await campaignsByIds(
    tx,
    rows.map((r) => r.preorderCampaignId),
  )
  const needsPrimary = marketId === null && [...all.values()].some((c) => c.marketIds.length > 0)
  const primaryMarketId = needsPrimary ? await cartPrimaryMarketId(tx) : null
  const campaigns = new Map(
    [...all].filter(([, c]) =>
      campaignApplies(c, { marketId, primaryMarketId, channel: 'online_store' }),
    ),
  )
  const campaignOf = (r: BuyableRow) =>
    r.preorderCampaignId ? (campaigns.get(r.preorderCampaignId) ?? null) : null
  // A limit counts the units sold past stock where checkout holds them (#1538).
  const limited = rows.filter((r) => {
    const s = resolvePreorderSettings(r, r.preorderOverride, campaignOf(r))
    return r.trackInventory && s.enabled && s.limit !== null
  })
  const home = new Map(
    limited.length
      ? (
          await tx
            .select()
            .from(homeSellingStock)
            .where(
              inArray(
                homeSellingStock.variantId,
                limited.map((r) => r.variantId),
              ),
            )
        ).map((h) => [h.variantId, h])
      : [],
  )
  const limitedIds = new Set(limited.map((r) => r.variantId))
  const located = new Map<string, number>()
  for (const c of campaigns.values()) {
    if (c.locationIds.length === 0) continue
    const ids = rows.filter((r) => r.preorderCampaignId === c.id).map((r) => r.variantId)
    const at = await availableAtLocations(tx, ids, c.locationIds)
    for (const id of ids) located.set(id, at.get(id) ?? 0)
  }
  const out = new Map<string, BuyState>()
  for (const r of rows) {
    const h = home.get(r.variantId)
    const row = limitedIds.has(r.variantId)
      ? { ...r, homeOnHand: h?.homeOnHand ?? null, homeReserved: h?.homeReserved ?? null }
      : r
    const state = buyState(row, campaignOf(r), located.get(r.variantId))
    if (state) out.set(r.variantId, state)
  }
  return out
}
