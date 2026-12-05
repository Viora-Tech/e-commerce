'use client'

import { createContext } from 'react'
import type { EmiOffersContext } from './app-blocks/emi-offers-types'

/**
 * The EMI & pay later app's offer for any price on the page, for the line under each product
 * tile's price (`components/product-card-emi.tsx`). The storefront provides it once per page
 * (`EmiTileProvider`, from the store's EMI config: no network read per tile); the app works the
 * offer out (`emiOfferFor` in `@commerce/plugin-emi/offer-for`, which depends on this package,
 * not the other way round). Null (the default, the admin canvas, a shopper abroad, the app off,
 * the theme's "Show EMI on product cards" off) draws no line.
 */
export type EmiTileOffer = (pricePaise: number) => EmiOffersContext | null

export const EmiTileContext = createContext<EmiTileOffer | null>(null)
