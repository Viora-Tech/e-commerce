'use client'

import { dealItems, type EmiBuy, type EmiBuyBlock, EmiOffersBlock } from '@commerce/blocks'
import { emiOfferFor } from '@commerce/plugin-emi/offer-for'
import { use } from 'react'
import { EmiOffersContext } from '@/lib/emi-offers-context'

type EmiOffersProps = {
  pricePaise: number
  /** Adds the selected variant to the cart: the sheet's "Buy with EMI" (`ProductView`). */
  onBuy?: EmiBuy | undefined
  /** Why the selected variant cannot be bought: "Buy with EMI" shows off, with the reason. */
  buyBlocked?: EmiBuyBlock | null | undefined
}

/**
 * The EMI & offers app's cards under the product price, for the selected variant: card EMI and
 * cardless EMI, each with its lowest monthly amount, and the Offers card when the merchant shows
 * offers, each opening the sheet, whose picked plan has a Buy button that opens checkout on it.
 * Mounted by the product page only when the app is installed and ready; draws nothing below the
 * merchant's minimum price.
 */
export default function EmiOffers({ pricePaise, onBuy, buyBlocked }: EmiOffersProps) {
  // Hooks
  const page = use(EmiOffersContext)

  // Render logic
  const offer = emiOfferFor(page?.config ?? null, pricePaise)
  const deals = dealItems(page?.deals, pricePaise)

  return (
    <EmiOffersBlock
      context={offer}
      onBuy={onBuy}
      buyBlocked={buyBlocked}
      title={page?.title}
      deals={deals}
    />
  )
}
