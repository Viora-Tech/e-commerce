'use client'

import { useEffect, useState } from 'react'
import { emiContent } from '@/data/emi'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import EmiPageFrame from './emi-page-frame'
import EmiPreview from './emi-preview'
import type { OfferCode } from './offer-codes-picker'
import OffersCard from './offers-card'
import { samplePaiseOf } from './sample-price'
import { useEmiSettings } from './use-emi-settings'

/**
 * EMI & offers' Offers page (10 Dec 2026): payment offers, discounts with the codes to show, and
 * free shipping; the live preview on the right shows the offers line for the bank offers typed.
 */
export default function EmiOffersPage() {
  // Hooks
  const copy = useCopy(emiContent)
  const state = useEmiSettings()
  const [codes, setCodes] = useState<OfferCode[] | null>(null)
  const [codesFailed, setCodesFailed] = useState(false)
  // The code picker; a member without Discounts access sees the message instead.
  useEffect(() => {
    api.emi.offerCodes().then(setCodes, () => setCodesFailed(true))
  }, [])

  // Render logic
  return (
    <EmiPageFrame
      state={state}
      title={copy.pages.offers.title}
      summary={copy.pages.offers.summary}
      main={(form) => (
        <OffersCard
          offers={form.offers}
          onChange={(offers) => state.patch({ offers })}
          codes={codes}
          codesFailed={codesFailed}
        />
      )}
      aside={(form) => <EmiPreview form={form} samplePaise={samplePaiseOf(form)} />}
    />
  )
}
