'use client'

import type { EmiDealsSettings } from '@commerce/plugin-emi/offer'
import { Switch } from '@commerce/ui/shadcn/switch'
import type { ReactNode } from 'react'
import SettingsCard from '@/components/settings/settings-card'
import SettingsRow from '@/components/settings/settings-row'
import { emiContent } from '@/data/emi'
import { useCopy } from '@/hooks/use-copy'
import BankOffersEditor from './bank-offers-editor'
import OfferCodesPicker, { type OfferCode } from './offer-codes-picker'

type OffersCardProps = {
  offers: EmiDealsSettings
  onChange: (next: EmiDealsSettings) => void
  /** The store's discount codes for the picker; null while loading or when they could not load. */
  codes: OfferCode[] | null
  codesFailed: boolean
}

type Kind = 'payment' | 'discounts' | 'freeShipping'

/**
 * The Offers card (EMI & offers, 9 Dec 2026): a switch per kind of offer the product page's
 * Offers card and tab list, with the merchant's bank and card offers under Payment offers and the
 * discount codes to show under Discounts. Every kind is off until the merchant turns it on.
 */
export default function OffersCard({ offers, onChange, codes, codesFailed }: OffersCardProps) {
  // Hooks
  const copy = useCopy(emiContent)

  // Helpers
  const toggle = (kind: Kind, on: boolean) => onChange({ ...offers, [kind]: on })
  const kindRow = (kind: Kind, extra?: ReactNode) => (
    <SettingsRow
      key={kind}
      label={copy.offers[kind].label}
      description={copy.offers[kind].help}
      htmlFor={`emi-offers-${kind}`}
    >
      <Switch
        id={`emi-offers-${kind}`}
        checked={offers[kind]}
        onCheckedChange={(v) => toggle(kind, v)}
      />
      {offers[kind] ? extra : null}
    </SettingsRow>
  )

  // Render logic
  const o = copy.offers

  return (
    <SettingsCard title={o.title} description={o.help}>
      {kindRow(
        'payment',
        <BankOffersEditor
          offers={offers.bankOffers}
          onChange={(bankOffers) => onChange({ ...offers, bankOffers })}
        />,
      )}
      {kindRow(
        'discounts',
        <OfferCodesPicker
          codes={codes}
          failed={codesFailed}
          picked={offers.codeIds}
          onChange={(codeIds) => onChange({ ...offers, codeIds })}
        />,
      )}
      {kindRow('freeShipping')}
    </SettingsCard>
  )
}
