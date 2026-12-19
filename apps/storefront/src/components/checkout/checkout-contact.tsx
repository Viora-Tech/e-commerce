'use client'

import CheckoutContactFields from '@/components/checkout/checkout-contact-fields'
import CheckoutOptIns from '@/components/checkout/checkout-opt-ins'
import CheckoutOtp from '@/components/checkout/checkout-otp'
import CheckoutPhoneCode from '@/components/checkout/checkout-phone-code'
import CheckoutPhoneNumber from '@/components/checkout/checkout-phone-number'
import CheckoutQuickSignIn from '@/components/checkout/checkout-quick-sign-in'
import { checkoutContent as content } from '@/data/checkout'
import { CK_LINK, CK_PANEL } from '@/lib/checkout-classes'
import { phoneCopy } from '@/lib/checkout-phone-copy'
import type { CheckoutFormModel } from '@/lib/use-checkout-form'

type CheckoutContactProps = { ck: CheckoutFormModel }

const otp = content.otp

/**
 * The Contact card's body. Signed in: their details (email locked when the account has one).
 * A guest (the default when Settings → Customer accounts allows guests): the mobile number
 * and the email, with "Sign in" in the card's heading. Signing in, or a store that needs an
 * account: a code to the mobile number, the store's quick ways in, and, when guests are
 * allowed, a way back to the plain fields. With the phone code step on (Settings → Checkout),
 * a guest starts with the mobile number alone and the code that fills in their last address.
 */
export default function CheckoutContact({ ck }: CheckoutContactProps) {
  // Render logic
  const { customer, signIn, accountRequired, settings } = ck
  const fields = (
    <CheckoutContactFields
      values={ck.form}
      errors={ck.shownErrors}
      customer={customer}
      emailOptional={settings.email === 'optional'}
      copy={ck.copy}
      onField={ck.set}
      onPhone={ck.handlePhone}
      onLeave={ck.handleLeave}
      countryCode={ck.form.countryCode}
    />
  )

  const withOptIn = (
    <div className="flex flex-col gap-4">
      <div className={`${CK_PANEL} p-5`}>{fields}</div>
      <CheckoutOptIns ck={ck} />
      {ck.phone.setup && !ck.abroad ? (
        <button
          type="button"
          onClick={() => ck.phone.chooseEmail(false)}
          className={`${CK_LINK} min-h-11 w-fit`}
        >
          {phoneCopy(ck.phone.setup.locale).useMobile}
        </button>
      ) : null}
    </div>
  )

  // Early returns
  if (customer) return withOptIn
  if (ck.phone.active) {
    return ck.phone.stage === 'code' ? (
      <CheckoutPhoneCode ck={ck} />
    ) : (
      <CheckoutPhoneNumber ck={ck} />
    )
  }
  // A guest's "Sign in" sits in the card's heading (`CheckoutForm`).
  if (ck.guest && !accountRequired) return withOptIn

  return (
    <div className="flex flex-col gap-6">
      <CheckoutOtp
        phone={ck.form.phone}
        email={ck.form.email}
        methods={signIn.methods}
        onPhone={ck.handlePhone}
        onEmail={ck.set('email')}
        note={accountRequired ? otp.required : null}
        onGuest={accountRequired ? undefined : () => ck.handleGuest(true)}
      />
      {signIn.options ? <CheckoutQuickSignIn options={signIn.options} /> : null}
    </div>
  )
}
