'use client'

import type { EmiOffersConfig } from '@commerce/plugin-emi/offer-for'
import type { ReactNode } from 'react'
import { EmiOffersContext } from '@/lib/emi-offers-context'

type EmiOffersProviderProps = {
  config: EmiOffersConfig
  /** The product's name, for the plans sheet's header. */
  title: string
  children: ReactNode
}

/** Hands the server-resolved EMI settings to `EmiOffers` inside the buy box. */
export default function EmiOffersProvider({ config, title, children }: EmiOffersProviderProps) {
  return <EmiOffersContext value={{ config, title }}>{children}</EmiOffersContext>
}
