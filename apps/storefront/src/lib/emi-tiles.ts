import type { EmiOffersConfig, EmiPlacementsConfig } from '@commerce/plugin-emi/offer-for'

/** Where the storefront can show the EMI & pay later offer (the app's "Where shoppers see it"). */
export type EmiPlace = keyof Pick<
  EmiPlacementsConfig,
  'productPage' | 'cart' | 'checkout' | 'tiles'
>

/** The app's own defaults for a config saved before placements existed (only tiles off). */
const DEFAULT_ON: Record<EmiPlace, boolean> = {
  productPage: true,
  cart: true,
  checkout: true,
  tiles: false,
}

/**
 * The store's EMI config where the merchant shows it, else null. A config without placements
 * (built before 9 Dec 2026) follows the app's defaults.
 */
export function emiConfigWhere(
  config: EmiOffersConfig | null,
  place: EmiPlace,
): EmiOffersConfig | null {
  if (!config) return null
  return (config.placements?.[place] ?? DEFAULT_ON[place]) ? config : null
}

/**
 * When product tiles in lists (home, collections, search, related products) show the EMI & pay
 * later line under the price ("or ₹X/month with EMI", `ProductCardEmi` in `@commerce/blocks`).
 * Pure; the layout reads the inputs once per page (`storeKeptEmi` in `emi-offers.ts`) and hands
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

/**
 * The config the tiles work their offer out from, or null when no tile shows the line: the
 * app's "from ₹X/month on product tiles" switch (off by default) and the theme's embed must
 * both allow it.
 */
export function tileEmiConfig({
  config,
  abroad,
  showOnCards,
}: TileEmiInput): EmiOffersConfig | null {
  if (abroad || !showOnCards) return null
  return emiConfigWhere(config, 'tiles')
}
