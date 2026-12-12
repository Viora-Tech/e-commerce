/** SOURCE OF TRUTH: checkout per market — WHAT: `checkoutMarket` (is the shopper's market abroad, and which countries the checkout offers), `outsideMarket` (the server's refusal of an address the market does not sell to), `sellsElsewhere` (the store has a market beyond this one, so India's checkout is India only) and `abroadStorePath` (India checkout's "Shop on our international store" link) / WHY: on /us an Indian saved address, the PIN code wording and the EMI line all leaked into checkout; and India's checkout once took any country a shipping zone covers, so a shopper abroad bought in rupees round the International catalog. The page and `checkoutAction` must agree on what each market allows */
import { checkoutCountry } from '@commerce/core/checkout-address'
import type { StoreMarketRoute } from '@commerce/db'

const HOME = 'IN'

/** What these rules read of a market (`storeMarkets`). */
type MarketRow = Pick<
  StoreMarketRoute,
  'isPrimary' | 'enabled' | 'subfolder' | 'hostname' | 'countries'
>

/** `x-market-own-countries` (`US`, `AE,SA,QA`) as codes; empty when the header is missing. */
export function ownCountries(header: string | null | undefined): string[] {
  return (header ?? '')
    .split(',')
    .map((c) => c.trim().toUpperCase())
    .filter((c) => /^[A-Z]{2}$/.test(c))
}

/**
 * The store has a market (enabled or not) selling to a country outside the shopper's own
 * market: then the countries abroad belong to those markets and their catalogs, and India's
 * checkout sells to India only. A store with no market rows, or with only its India market,
 * has nothing elsewhere: its checkout keeps every country a shipping zone covers, as before.
 */
export function sellsElsewhere(
  markets: readonly MarketRow[],
  ownCountriesHeader: string | null | undefined,
): boolean {
  const own = ownCountries(ownCountriesHeader)
  if (own.length === 0) return false
  return markets.some((m) => m.countries.some((c) => !own.includes(c.toUpperCase())))
}

/**
 * `x-market-own-countries` looked up on the server, for a request that came without it (the
 * branded checkout host routes no market): the market `marketId` (the cart's or the page's),
 * else the primary one; a primary market saved without countries is India. Empty only for a
 * store without market rows, which refuses nothing here (`outsideMarket`). Placing the order
 * checks the same again (core `marketRefusal`), so a missing header never lets an address by.
 */
export function ownCountriesOf(
  markets: readonly (MarketRow & { id: string })[],
  marketId: string | null | undefined,
): string {
  const primary = markets.find((m) => m.isPrimary)
  const picked = (marketId ? markets.find((m) => m.id === marketId) : undefined) ?? primary
  if (!picked) return ''
  if (picked.countries.length === 0 && picked.isPrimary) return HOME
  return picked.countries.join(',')
}

type CheckoutMarket = {
  /** The market sells outside India: no saved (Indian) addresses, no EMI, no PIN code. */
  abroad: boolean
  /** The countries the Country picker offers. */
  countries: string[]
}

/**
 * The checkout as the shopper's market sets it. India's market offers India only once the
 * store has markets abroad (`sellsElsewhere`); a store without them keeps every country a
 * shipping zone covers, as before. A market abroad offers only its own countries the store
 * ships to; when no zone covers them yet, its own countries still, so the shopper sees their
 * country and Shipping says it is not covered (never an Indian form).
 */
export function checkoutMarket(input: {
  /** `x-market-own-countries`. */
  ownCountries: string | null | undefined
  /** `x-market-country`: the shopper's country in the market (used when the list is missing). */
  marketCountry: string | null | undefined
  /** India plus every country a shipping zone covers (`storeCheckoutCountries`). */
  offered: readonly string[]
  /** `sellsElsewhere`: other markets sell abroad, so India's checkout is India only. */
  sellsElsewhere?: boolean
}): CheckoutMarket {
  const listed = ownCountries(input.ownCountries)
  const own = listed.length ? listed : [checkoutCountry(input.marketCountry)]
  if (own.includes(HOME)) {
    if (!input.sellsElsewhere) return { abroad: false, countries: [...input.offered] }
    const shipped = input.offered.filter((c) => own.includes(c))
    return { abroad: false, countries: shipped.length ? shipped : [HOME] }
  }
  const shipped = input.offered.filter((c) => own.includes(c))
  return { abroad: true, countries: shipped.length ? shipped : own }
}

/**
 * The server's check behind the picker: an address outside the market's countries is refused.
 * On a market abroad, a saved Indian address or an old tab's draft; on India's market, once
 * the store sells abroad through other markets (`sellsElsewhere`), any address outside India.
 * A store without markets abroad refuses nothing here; zones and couriers judge the address.
 */
export function outsideMarket(
  ownCountriesHeader: string | null | undefined,
  countryCode: string,
  elsewhere = false,
): boolean {
  const own = ownCountries(ownCountriesHeader)
  if (own.length === 0) return false
  if (own.includes(HOME) && !elsewhere) return false
  return !own.includes(checkoutCountry(countryCode))
}

/**
 * Where India's checkout sends a shopper with an address abroad: the same checkout in an
 * enabled market abroad, on this host (a subfolder such as `/us`), so the cart cookie and the
 * cart come along. The market selling to the shopper's own country first, else the first
 * enabled market abroad. Null when none is enabled (no link), or for a market on its own domain
 * (the cart cookie stays on this host).
 */
export function abroadStorePath(
  markets: readonly MarketRow[],
  ownCountriesHeader: string | null | undefined,
  visitorCountry: string | null | undefined,
): string | null {
  const own = ownCountries(ownCountriesHeader)
  if (!own.includes(HOME)) return null
  const reachable = markets.filter(
    (m) =>
      m.enabled &&
      !m.isPrimary &&
      !m.hostname &&
      !!m.subfolder &&
      !m.countries.some((c) => own.includes(c.toUpperCase())),
  )
  const visitor = (visitorCountry ?? '').trim().toUpperCase()
  const pick =
    reachable.find((m) => m.countries.some((c) => c.toUpperCase() === visitor)) ?? reachable[0]
  return pick?.subfolder ? `/${pick.subfolder}/checkout` : null
}
