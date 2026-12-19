'use client'

import CheckoutField from '@/components/checkout/checkout-field'
import CheckoutOptIns from '@/components/checkout/checkout-opt-ins'
import { CK_PANEL } from '@/lib/checkout-classes'
import { fieldId } from '@/lib/checkout-validation'
import type { CheckoutFormModel } from '@/lib/use-checkout-form'

type CheckoutEmailBlockProps = { ck: CheckoutFormModel }

/**
 * The receipt's email and the two opt-ins, under the address. Only where Contact asks for the
 * mobile number alone (the phone code step); everywhere else they sit in Contact.
 */
export default function CheckoutEmailBlock({ ck }: CheckoutEmailBlockProps) {
  // Render logic
  const optional = ck.settings.email === 'optional'
  const f = ck.copy.fields

  return (
    <div className="flex flex-col gap-4">
      <div className={`${CK_PANEL} p-5`}>
        <CheckoutField
          id={fieldId('email')}
          label={optional ? f.emailOptional : f.email}
          type="email"
          inputMode="email"
          required={!optional}
          autoComplete="email"
          placeholder={f.emailPlaceholder}
          value={ck.form.email}
          onChange={ck.set('email')}
          onBlur={() => ck.handleLeave('email')}
          error={ck.shownErrors.email}
        />
      </div>
      <CheckoutOptIns ck={ck} />
    </div>
  )
}
