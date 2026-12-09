'use client'

import type { EmiDeals } from '@commerce/blocks'
import type { EmiOffersConfig } from '@commerce/plugin-emi/offer-for'
import type { ReactNode } from 'react'
import { EmiOffersContext } from '@/lib/emi-offers-context'

type EmiOffersProviderProps = {
  config: EmiOffersConfig
  /** The product's name, for the plans sheet's header. */
  title: string
  /** The Offers card's data for the product; null hides the card. */
  deals?: EmiDeals | null | undefined
  children: ReactNode
}

/** Hands the server-resolved EMI settings and offers to `EmiOffers` inside the buy box. */
export default function EmiOffersProvider({
  config,
  title,
  deals = null,
  children,
}: EmiOffersProviderProps) {
  return <EmiOffersContext value={{ config, title, deals }}>{children}</EmiOffersContext>
}
