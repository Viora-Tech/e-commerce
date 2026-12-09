'use client'

import type { EmiDeals } from '@commerce/blocks'
import type { EmiOffersConfig } from '@commerce/plugin-emi/offer-for'
import { createContext } from 'react'

/**
 * The EMI & offers app's settings for this product page, so the cards under the price (which
 * ProductView renders with only the selected variant's price) can work out the offer for
 * whichever variant the shopper picks. `title`: the product's name for the sheet's header.
 * `deals`: the Offers card's data for the product (`lib/emi-deals.ts`); null hides the card.
 */
export const EmiOffersContext = createContext<{
  config: EmiOffersConfig
  title: string | null
  deals?: EmiDeals | null | undefined
} | null>(null)
