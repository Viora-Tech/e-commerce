'use client'

import { EmiTileContext } from '@commerce/blocks'
import { type EmiOffersConfig, emiOfferFor } from '@commerce/plugin-emi/offer-for'
import type { ReactNode } from 'react'

type EmiTileProviderProps = {
  /** From `tileEmiConfig`: null when no tile on the page shows the EMI line. */
  config: EmiOffersConfig | null
  children: ReactNode
}

/**
 * Gives every product tile on the page the EMI & pay later offer for its price
 * (`ProductCardEmi` in `@commerce/blocks`), worked out in place from the store's config the
 * layout read once: no request per tile.
 */
export default function EmiTileProvider({ config, children }: EmiTileProviderProps) {
  // Render logic
  const offerFor = config ? (pricePaise: number) => emiOfferFor(config, pricePaise) : null

  return <EmiTileContext value={offerFor}>{children}</EmiTileContext>
}
