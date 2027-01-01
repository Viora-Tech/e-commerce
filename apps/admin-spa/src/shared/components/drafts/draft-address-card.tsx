'use client'

import type { ReactNode } from 'react'
import DraftAddressFields from '@/components/drafts/draft-address-fields'
import type { DraftFormState } from '@/components/drafts/draft-form-state'
import DataCard from '@/components/layout/data-card'
import { draftEditorContent } from '@/data/drafts'
import { useCopy } from '@/hooks/use-copy'

type DraftAddressCardProps = {
  address: DraftFormState['address']
  onChange: (address: DraftFormState['address']) => void
  /** The countries the store's markets sell to: the Country picker lists them first. */
  countries: readonly string[]
  /** The market the country sells under (`DraftMarketNote`), under the Country picker. */
  market?: ReactNode
}

/** Where the draft ships. Billing is its own card beside it (`DraftBillingCard`). */
export default function DraftAddressCard({
  address,
  onChange,
  countries,
  market,
}: DraftAddressCardProps) {
  // Hooks
  const copy = useCopy(draftEditorContent)

  // Render logic
  return (
    <DataCard title={copy.address.heading} bodyClassName="flex flex-col gap-4">
      <DraftAddressFields
        idPrefix="draft-addr"
        address={address}
        onChange={onChange}
        countries={countries}
        afterCountry={market}
      />
    </DataCard>
  )
}
