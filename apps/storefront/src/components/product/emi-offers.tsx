'use client'

import { type EmiBuy, EmiOffersBlock } from '@commerce/blocks'
import { emiOfferFor } from '@commerce/plugin-emi/offer-for'
import { use } from 'react'
import { EmiOffersContext } from '@/lib/emi-offers-context'

type EmiOffersProps = {
  pricePaise: number
  /** Adds the selected variant to the cart: each plan's "Buy with this plan" (`ProductView`). */
  onBuy?: EmiBuy | undefined
}

/**
 * The EMI & pay later app's line under the product price, for the selected
 * variant: the cheapest monthly option across the store's EMI providers, and
 * View plans for the full list, each plan with a Buy button that opens
 * checkout on it. Mounted by the product page only when the app is installed
 * and ready; draws nothing below the merchant's minimum price.
 */
export default function EmiOffers({ pricePaise, onBuy }: EmiOffersProps) {
  // Hooks
  const config = use(EmiOffersContext)

  // Render logic
  const offer = emiOfferFor(config, pricePaise)

  return <EmiOffersBlock context={offer} onBuy={onBuy} />
}
