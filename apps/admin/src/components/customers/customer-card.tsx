'use client'

import type { ConsentChannel } from '@commerce/core/privacy'
import DataCard from '@/components/layout/data-card'
import { customerPageContent } from '@/data/customer-page'
import { useCopy } from '@/hooks/use-copy'
import CustomerAddressSection from './customer-address-section'
import CustomerContactSection from './customer-contact-section'
import type { CustomerDetail } from './customer-detail-types'
import CustomerMarketingSection, { type ConsentWithChannels } from './customer-marketing-section'

type CustomerCardProps = {
  customer: CustomerDetail
  onEdit: () => void
  onChanged: () => void
  /** Null until the consent read answers; the marketing part waits for it. */
  consent: ConsentWithChannels | null
  /** The consent switches as edited; the page's save bar records them. */
  consentValue: Record<ConsentChannel, boolean>
  onConsentChange: (channel: ConsentChannel, granted: boolean) => void
}

/**
 * Shopify's Customer card in our card style: contact information, the default address (with
 * the rest one click away) and marketing consent, as three small parts of one card.
 */
export default function CustomerCard({
  customer,
  onEdit,
  onChanged,
  consent,
  consentValue,
  onConsentChange,
}: CustomerCardProps) {
  // Hooks
  const copy = useCopy(customerPageContent)

  // Render logic
  return (
    <DataCard title={copy.customer.heading} bodyClassName="flex flex-col divide-y divide-border">
      <CustomerContactSection customer={customer} onEdit={onEdit} onChanged={onChanged} />
      <CustomerAddressSection customer={customer} onChanged={onChanged} />
      {consent ? (
        <CustomerMarketingSection
          customerId={customer.id}
          customerLabel={customer.name || customer.email || customer.phone || ''}
          consent={consent}
          value={consentValue}
          onChange={onConsentChange}
          hasPhone={Boolean(customer.phone)}
        />
      ) : null}
    </DataCard>
  )
}
