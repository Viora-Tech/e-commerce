'use client'

import { useEffect } from 'react'
import CheckoutField from '@/components/checkout/checkout-field'
import { checkoutContent as content } from '@/data/checkout'
import { CK_PANEL } from '@/lib/checkout-classes'
import { phoneForCountry } from '@/lib/checkout-form-state'
import { phoneCopy } from '@/lib/checkout-phone-copy'
import { fieldId } from '@/lib/checkout-validation'
import type { CheckoutFormModel } from '@/lib/use-checkout-form'

type CheckoutPhoneNumberProps = { ck: CheckoutFormModel }

/**
 * Contact with the mobile number alone (Settings → Checkout → Phone code). Continue, in the
 * bottom bar or under the card, asks for the code; the ordinary contact fields are one link away
 * for a shopper without an Indian number.
 */
export default function CheckoutPhoneNumber({ ck }: CheckoutPhoneNumberProps) {
  // Hooks
  // Back from the code to change the number: straight into the field.
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, when the field comes back.
  useEffect(() => {
    if (ck.phone.asked && ck.step === 'contact') document.getElementById(fieldId('phone'))?.focus()
  }, [])

  // Render logic
  const copy = phoneCopy(ck.phone.setup?.locale).number

  return (
    <div className="flex flex-col gap-4">
      <div className={`${CK_PANEL} p-5`}>
        <CheckoutField
          id={fieldId('phone')}
          label={copy.label}
          prefix={content.otp.countryCode}
          type="tel"
          inputMode="tel"
          required
          autoComplete="tel-national"
          placeholder={copy.placeholder}
          value={phoneForCountry(ck.form.phone, 'IN')}
          onChange={(e) => ck.handlePhone(e.target.value)}
          onBlur={() => ck.handleLeave('phone')}
          error={ck.shownErrors.phone}
        />
      </div>
      <p className="flex flex-wrap items-center gap-x-1.5 text-[0.875rem] text-ck-muted">
        {copy.noNumber}
        <button
          type="button"
          onClick={() => ck.phone.chooseEmail(true)}
          className="inline-flex min-h-11 cursor-pointer items-center rounded-sm font-semibold text-ck-ink underline underline-offset-2 outline-none focus-visible:[box-shadow:0_0_0_3px_var(--ck-ring)]"
        >
          {copy.useEmail}
        </button>
      </p>
    </div>
  )
}
