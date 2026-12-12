/** SOURCE OF TRUTH: placeOrder's market check — WHAT: `marketRefusal` (is the shipping country one the checkout's market sells to) and the `enforceMarket` step / WHY: the storefront's India-only guard failed open when the market header was missing (the branded checkout host sends none), so a UK shopper could buy in rupees from India's prices (order #2575); the server now refuses whatever the page sent */
import { market, marketRegion, type StoreTx } from '@commerce/db'
import { checkoutCountry } from '../checkout/address-abroad'
import { OutsideMarket } from '../errors'
import { lineShips } from '../shipping/profiles'
import type { WorkflowStep } from '../workflow/run'
import type { State } from './place-order-types'

const HOME = 'IN'

/** What the check reads of a market. */
export type MarketCountries = {
  id: string
  isPrimary: boolean
  /** ISO 3166-1 codes. */
  countries: readonly string[]
}

/**
 * Why the order may not ship to `countryCode` from the market it was checked out in, or null
 * when it may. The market is `marketId`'s, else the primary one (a cart with no market, or a
 * market since deleted: the order is priced in the primary market too). A store without market
 * rows refuses nothing, and so does a primary market while no other market sells elsewhere (a
 * single-market store keeps every country a shipping zone covers, as before markets). A market
 * abroad sells to its own countries only.
 */
export function marketRefusal(
  markets: readonly MarketCountries[],
  marketId: string | null | undefined,
  countryCode: unknown,
): { countryCode: string; homeMarket: boolean } | null {
  const primary = markets.find((m) => m.isPrimary) ?? null
  const picked = (marketId ? markets.find((m) => m.id === marketId) : null) ?? primary
  if (!picked) return null
  const listed = picked.countries.map((c) => c.toUpperCase())
  // A primary market saved without countries is India's (the storefront's fallback market).
  const own = listed.length === 0 && picked.isPrimary ? [HOME] : listed
  const country = checkoutCountry(countryCode)
  if (own.includes(country)) return null
  const home = picked.isPrimary || own.includes(HOME)
  const elsewhere = markets.some((m) => m.countries.some((c) => !own.includes(c.toUpperCase())))
  if (home && !elsewhere) return null
  return { countryCode: country, homeMarket: home }
}

/** Every market of the store (enabled or not) with its countries. */
export async function marketCountries(tx: StoreTx): Promise<MarketCountries[]> {
  const rows = await tx.select({ id: market.id, isPrimary: market.isPrimary }).from(market)
  if (rows.length === 0) return []
  const regions = await tx
    .select({ marketId: marketRegion.marketId, code: marketRegion.countryCode })
    .from(marketRegion)
  return rows.map((m) => ({
    ...m,
    countries: regions.filter((r) => r.marketId === m.id).map((r) => r.code),
  }))
}

/**
 * Refuse a shipping country the checkout's market does not sell to, before anything is priced
 * or held. The market is the one the order is charged in (`createOrder`: the page's market,
 * else the cart's). Nothing to ship (gift cards, services, downloads) is never refused here.
 * Admin draft orders and imported orders never run placeOrder, so this never touches them.
 */
export const enforceMarket: WorkflowStep<State> = {
  name: 'enforceMarket',
  async run({ ctx, input, lines, cartMarketId }) {
    const to = input.checkout?.address
    if (!to || !lines.some(lineShips)) return {}
    const marketId = input.marketId !== undefined ? input.marketId : cartMarketId
    const refused = marketRefusal(await marketCountries(ctx.tx), marketId, to.countryCode)
    if (refused) throw new OutsideMarket(refused.countryCode, refused.homeMarket, ctx.storeId)
    return {}
  },
}
