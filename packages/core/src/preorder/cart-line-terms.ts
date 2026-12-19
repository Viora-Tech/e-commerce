/** SOURCE OF TRUTH: cartLineTerms, campaignLinesNow — WHAT: how a cart line sells now under its product's pre-order campaign: the campaign that applies, pre-order or from stock, and the unit price / WHY: the cart's re-pricing (`cart/reprice.ts`), checkout's deposit (`cart-deposit.ts`) and `placeOrder` (`order/place-order-load.ts`) must give one answer, or a shopper is charged another amount than the page showed */
import type { StoreContext } from '../context'
import {
  campaignApplies,
  type PreorderCampaignTerms,
  preorderUnitPrice,
  soldOutInCartOutcome,
} from './campaigns'
import { availableAtLocations, campaignsByIds, cartPrimaryMarketId } from './campaigns-service'
import { type PreorderSettings, type ProductPreorderRow, resolvePreorderSettings } from './settings'

/** A cart line with what its variant, product and stock say now. */
export type CartLineNow = ProductPreorderRow & {
  variantId: string
  quantity: number
  unitPricePaise: number
  /** The price it was added at, when the line was re-priced upwards since. */
  saleEndedFromPaise: number | null
  /** The live list price; null when it was withdrawn. */
  variantPricePaise: number | null
  /** It went into the cart as a pre-order. */
  linePreorder: boolean
  lineCampaignId: string | null
  productCampaignId: string | null
  preorderOverride: Parameters<typeof resolvePreorderSettings>[1]
  trackInventory: boolean
  giftCard: boolean
  onHand: number | null
  reserved: number | null
}

export type CartLineTerms = {
  campaign: PreorderCampaignTerms | null
  /** `enabled` is false on a campaign line that sells from stock. */
  settings: PreorderSettings
  unitPricePaise: number
}

/**
 * Campaign rules re-checked whatever the line says (#143): a line in stock when it went in that
 * sold out since turns into a pre-order or is refused (`sold_out_in_cart`), and the pre-order
 * discount prices only lines that sell as pre-orders under the campaign now. `campaign` is the
 * one that applies here; `campaignFree` its own locations' free stock when it names some.
 */
export function cartLineTerms(
  r: CartLineNow,
  campaign: PreorderCampaignTerms | null,
  campaignFree?: number | undefined,
): CartLineTerms {
  const settings = resolvePreorderSettings(r, r.preorderOverride, campaign)
  if (!campaign || !settings.enabled) {
    // Priced by a campaign that no longer applies: back to the list price, never below what the
    // line was added at. A re-priced line remembers that price in `saleEndedFromPaise`.
    const unitPricePaise =
      r.lineCampaignId && r.variantPricePaise != null
        ? Math.max(r.variantPricePaise, r.saleEndedFromPaise ?? r.unitPricePaise)
        : r.unitPricePaise
    return { campaign: null, settings, unitPricePaise }
  }
  const tracked = r.trackInventory && !r.giftCard
  const available = campaignFree ?? Math.max(0, (r.onHand ?? 0) - (r.reserved ?? 0))
  const outcome = soldOutInCartOutcome({
    wasPreorder: r.linePreorder,
    soldOut: tracked && available < r.quantity,
    rule: campaign.soldOutInCart,
  })
  const preorder = outcome === 'preorder'
  const list = r.variantPricePaise ?? r.unitPricePaise
  // `block` sells the line from stock, so routing refuses it as out of stock.
  return {
    campaign,
    settings: preorder ? settings : { ...settings, enabled: false },
    unitPricePaise: preorder ? preorderUnitPrice(list, campaign) : list,
  }
}

/**
 * `cartLineTerms` for a cart's lines, in their order. A line's campaign is its product's now (a
 * product that joined one after it went into the cart takes it), while that applies to this
 * cart: active, online store, the cart's market. Reads nothing for products outside campaigns.
 */
export async function campaignLinesNow(
  ctx: StoreContext,
  marketId: string | null,
  rows: readonly CartLineNow[],
): Promise<CartLineTerms[]> {
  const campaigns = await campaignsByIds(
    ctx.tx,
    rows.map((r) => r.productCampaignId),
  )
  const needsPrimary = !marketId && [...campaigns.values()].some((c) => c.marketIds.length > 0)
  const primaryMarketId = needsPrimary ? await cartPrimaryMarketId(ctx.tx) : null
  const out: CartLineTerms[] = []
  for (const r of rows) {
    const c = (r.productCampaignId && campaigns.get(r.productCampaignId)) || null
    const at = { marketId, primaryMarketId, channel: 'online_store' as const }
    const campaign = campaignApplies(c, at) ? c : null
    // A campaign that names its locations counts only their stock.
    const free = campaign?.locationIds.length
      ? ((await availableAtLocations(ctx.tx, [r.variantId], campaign.locationIds)).get(
          r.variantId,
        ) ?? 0)
      : undefined
    out.push(cartLineTerms(r, campaign, free))
  }
  return out
}
