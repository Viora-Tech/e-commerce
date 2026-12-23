import Link from 'next/link'
import CheckoutIcon from '@/components/checkout/checkout-icon'
import type { HelpContent } from '@/data/help'
import { ACCOUNT_CARD, ACCOUNT_CARD_TITLE } from '@/lib/account-classes'
import { CK_BUTTON_PRIMARY } from '@/lib/checkout-classes'
import type { HelpContact } from '@/lib/help-page'

type HelpStillCardProps = {
  contact: HelpContact
  copy: HelpContent['still']
}

/**
 * "Still need help?" under the questions (beside them on a wide screen): WhatsApp when the shop
 * has a mobile number, otherwise a link to the Contact us tab; nothing when it has no contact
 * details at all.
 */
export default function HelpStillCard({ contact, copy }: HelpStillCardProps) {
  // Early returns
  if (!contact.whatsapp && !contact.email && !contact.phone) return null

  // Render logic
  return (
    <section className={ACCOUNT_CARD} aria-labelledby="help-still">
      <h2 id="help-still" className={ACCOUNT_CARD_TITLE}>
        {copy.title}
      </h2>
      <p className="-mt-1 text-[0.875rem] leading-normal text-ck-muted">
        {contact.whatsapp ? copy.body : copy.bodyNoChat}
      </p>
      {contact.whatsapp ? (
        <a
          href={contact.whatsapp}
          target="_blank"
          rel="noopener noreferrer"
          className={`${CK_BUTTON_PRIMARY} h-12! whitespace-nowrap no-underline`}
        >
          <CheckoutIcon name="whatsapp" className="size-4.5" />
          {copy.whatsapp}
        </a>
      ) : (
        <Link
          href="/help?tab=contact"
          scroll={false}
          className={`${CK_BUTTON_PRIMARY} h-12! whitespace-nowrap no-underline`}
        >
          {copy.contact}
        </Link>
      )}
    </section>
  )
}
