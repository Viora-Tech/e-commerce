import type { EmiOffersConfig } from '@commerce/plugin-emi/offer-for'

/**
 * When product tiles in lists (home, collections, search, related products) show the EMI & pay
 * later line under the price ("or ₹X/month with EMI", `ProductCardEmi` in `@commerce/blocks`).
 * Pure; the layout reads the inputs once per page (`storeTileEmi` in `emi-offers.ts`) and hands
 * the result to `EmiTileProvider`. The minimum price is checked per tile by `emiOfferFor`.
 */
export type TileEmiInput = {
  /** The store's EMI config: null unless the app is installed, on and a provider is ready. */
  config: EmiOffersConfig | null
  /** The shopper is in a market abroad: EMI is an Indian way to pay, as on the product page. */
  abroad: boolean
  /** Theme settings → Product cards → "Show EMI on product cards", resolved (`cardShowsEmi`). */
  showOnCards: boolean
}

/** The config the tiles work their offer out from, or null when no tile shows the line. */
export function tileEmiConfig({
  config,
  abroad,
  showOnCards,
}: TileEmiInput): EmiOffersConfig | null {
  if (!config || abroad || !showOnCards) return null
  return config
}
