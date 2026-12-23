import Link from 'next/link'
import CheckoutIcon from '@/components/checkout/checkout-icon'
import type { HelpContent } from '@/data/help'
import type { HelpContact as HelpContactInfo } from '@/lib/help-page'
import HelpContactRow from './help-contact-row'

type HelpContactProps = {
  contact: HelpContactInfo
  copy: HelpContent['contact']
}

/**
 * The Contact us tab (Figma 1442:16474): WhatsApp, Email and Call, read from Settings › General
 * (contact email and phone); a row whose setting is empty is left out. Side by side on a wide
 * screen. The order tip points at the order page's help panel, which knows the order.
 */
export default function HelpContact({ contact, copy }: HelpContactProps) {
  // Render logic
  return (
    <div className="flex flex-col gap-4">
      {contact.whatsapp || contact.email || contact.phone ? (
        <div className="grid gap-4 md:grid-cols-3">
          {contact.whatsapp && contact.phone ? (
            <HelpContactRow
              href={contact.whatsapp}
              icon="whatsapp"
              title={copy.whatsapp}
              value={contact.phone}
              hint={copy.whatsappHint}
              external
            />
          ) : null}
          {contact.email ? (
            <HelpContactRow
              href={`mailto:${contact.email}`}
              icon="mail"
              title={copy.email}
              value={contact.email}
              hint={copy.emailHint}
            />
          ) : null}
          {contact.phone ? (
            <HelpContactRow
              href={`tel:${contact.phone.replace(/[^\d+]/g, '')}`}
              icon="phone"
              title={copy.call}
              value={contact.phone}
              hint={copy.callHint}
            />
          ) : null}
        </div>
      ) : (
        <p className="text-[0.9375rem] text-ck-muted">{copy.none}</p>
      )}
      <div className="flex items-start gap-3 rounded-ck border border-ck-line p-4">
        <CheckoutIcon name="package" className="mt-0.5 size-4.5 shrink-0 text-ck-muted" />
        <p className="min-w-0 flex-1 text-[0.8125rem] leading-normal text-ck-muted">
          {copy.orderTip}{' '}
          <Link
            href="/account"
            className="font-medium text-ck-ink! underline underline-offset-4 outline-none focus-visible:[box-shadow:0_0_0_3px_var(--ck-ring)]"
          >
            {copy.orders}
          </Link>
        </p>
      </div>
    </div>
  )
}
