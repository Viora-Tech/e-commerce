'use client'

import { Pencil } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import ContactActions from '@/components/layout/contact-actions'
import KeyValueList from '@/components/layout/key-value-list'
import { customerPageContent } from '@/data/customer-page'
import { customerDetailContent } from '@/data/customers'
import { useCopy } from '@/hooks/use-copy'
import { telUrl } from '@/lib/customer-contact'
import { phoneForDisplay } from '@/lib/phone-display'
import ContactPhonePrompt from './contact-phone-prompt'
import CustomerCardSection from './customer-card-section'
import type { CustomerDetail } from './customer-detail-types'

type CustomerContactSectionProps = {
  customer: CustomerDetail
  onEdit: () => void
  /** The contact phone was taken from their order; reload the customer. */
  onChanged: () => void
}

/**
 * The Customer card's contact information: email and phone with copy buttons, one-tap WhatsApp
 * and call, and Edit. With no phone, offers the mobile from their latest order (one click) or
 * "Add phone".
 */
export default function CustomerContactSection({
  customer,
  onEdit,
  onChanged,
}: CustomerContactSectionProps) {
  // Hooks
  const copy = useCopy(customerDetailContent)
  const page = useCopy(customerPageContent)

  // Render logic
  const c = copy.profile
  const call = telUrl(customer.phone)

  return (
    <CustomerCardSection
      title={page.customer.contact}
      action={
        <Button variant="ghost" size="sm" onClick={onEdit}>
          <Pencil aria-hidden="true" />
          {copy.actions.edit}
        </Button>
      }
    >
      <KeyValueList
        variant="grid"
        rows={[
          {
            label: c.email,
            value: customer.email,
            href: customer.email ? `mailto:${customer.email}` : undefined,
            // Wraps instead of cutting the address short: the card has room (#41).
            copy: true,
            hidden: !customer.email,
          },
          {
            label: c.phone,
            value: customer.phone ? phoneForDisplay(customer.phone) : copy.contactPhone.missing,
            href: call ?? undefined,
            copy: Boolean(customer.phone),
            tone: customer.phone ? 'default' : 'muted',
          },
        ]}
      />
      {customer.phone ? (
        <ContactActions
          phone={customer.phone}
          className="mt-1"
          chat={{ target: { kind: 'customer', id: customer.id }, onOpened: onChanged }}
        />
      ) : (
        <div className="mt-1">
          <ContactPhonePrompt
            customerId={customer.id}
            suggestion={customer.phoneSuggestion}
            onAdd={onEdit}
            onSaved={onChanged}
          />
        </div>
      )}
    </CustomerCardSection>
  )
}
