/** SOURCE OF TRUTH: checkout on a market abroad — WHAT: `checkoutMarket` (is the shopper's market abroad, and which countries the checkout offers there) and `outsideMarket` (the server's refusal of an address the market does not sell to) / WHY: on /us an Indian saved address, the PIN code wording and the EMI line all leaked into checkout; the page and `checkoutAction` must agree on what a market abroad allows */
import { checkoutCountry } from '@commerce/core/checkout-address'

const HOME = 'IN'

/** `x-market-own-countries` (`US`, `AE,SA,QA`) as codes; empty when the header is missing. */
export function ownCountries(header: string | null | undefined): string[] {
  return (header ?? '')
    .split(',')
    .map((c) => c.trim().toUpperCase())
    .filter((c) => /^[A-Z]{2}$/.test(c))
}

export type CheckoutMarket = {
  /** The market sells outside India: no saved (Indian) addresses, no EMI, no PIN code. */
  abroad: boolean
  /** The countries the Country picker offers. */
  countries: string[]
}

/**
 * The checkout as the shopper's market sets it. India's market (or a store without markets)
 * keeps every country a shipping zone covers, as before. A market abroad offers only its own
 * countries the store ships to; when no zone covers them yet, its own countries still, so the
 * shopper sees their country and Shipping says it is not covered (never an Indian form).
 */
export function checkoutMarket(input: {
  /** `x-market-own-countries`. */
  ownCountries: string | null | undefined
  /** `x-market-country`: the shopper's country in the market (used when the list is missing). */
  marketCountry: string | null | undefined
  /** India plus every country a shipping zone covers (`storeCheckoutCountries`). */
  offered: readonly string[]
}): CheckoutMarket {
  const listed = ownCountries(input.ownCountries)
  const own = listed.length ? listed : [checkoutCountry(input.marketCountry)]
  if (own.includes(HOME)) return { abroad: false, countries: [...input.offered] }
  const shipped = input.offered.filter((c) => own.includes(c))
  return { abroad: true, countries: shipped.length ? shipped : own }
}

/**
 * The server's check behind the picker: on a market abroad, an address outside the market's
 * countries (a saved Indian address, an old tab's draft) is refused. India's market refuses
 * nothing here; zones and couriers judge the address as before.
 */
export function outsideMarket(
  ownCountriesHeader: string | null | undefined,
  countryCode: string,
): boolean {
  const own = ownCountries(ownCountriesHeader)
  if (own.length === 0 || own.includes(HOME)) return false
  return !own.includes(checkoutCountry(countryCode))
}
