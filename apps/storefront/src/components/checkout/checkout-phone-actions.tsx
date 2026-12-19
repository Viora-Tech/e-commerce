import CheckoutIcon from '@/components/checkout/checkout-icon'
import { checkoutContent as content } from '@/data/checkout'
import { CK_BUTTON_PRIMARY } from '@/lib/checkout-classes'
import { phoneCopy } from '@/lib/checkout-phone-copy'
import type { CheckoutFormModel } from '@/lib/use-checkout-form'

type CheckoutPhoneActionsProps = {
  ck: CheckoutFormModel
  /** The checkout's one form: the main button submits it, as Enter does. */
  form: string
}

/**
 * The phone step's buttons, in the bottom bar on a phone and under the card on a computer:
 * Continue on the number, then Check code with "Continue without a code" always under it.
 */
export default function CheckoutPhoneActions({ ck, form }: CheckoutPhoneActionsProps) {
  // Render logic
  const { stage, asked, problem, code, busy } = ck.phone
  const copy = phoneCopy(ck.phone.setup?.locale)
  // Nothing to check: no code went out, or too many were wrong.
  const onlySkip = stage === 'code' && (asked?.kind === 'failed' || problem === 'locked')
  const checking = stage === 'code' && !onlySkip
  const label = checking
    ? busy
      ? copy.code.checking
      : copy.code.check
    : onlySkip
      ? copy.code.skip
      : busy
        ? copy.number.sending
        : content.continueLabel

  return (
    <div className="flex w-full flex-col gap-1.5 lg:w-auto lg:flex-row-reverse lg:gap-3">
      <button
        type="submit"
        form={form}
        disabled={busy || (checking && code.length < 6)}
        aria-busy={busy}
        className={`${CK_BUTTON_PRIMARY} lg:w-auto`}
      >
        {busy ? (
          <CheckoutIcon name="spinner" className="size-4 animate-spin motion-reduce:animate-none" />
        ) : null}
        {label}
      </button>
      {checking ? (
        <button
          type="button"
          onClick={() => ck.phone.skip(ck.afterPhone)}
          className="min-h-11 cursor-pointer rounded-ck-button bg-transparent! px-4 text-[0.9375rem] font-semibold text-ck-ink outline-none transition-colors duration-150 hover:bg-ck-soft! focus-visible:[box-shadow:0_0_0_3px_var(--ck-ring)] motion-reduce:transition-none"
        >
          {copy.code.skip}
        </button>
      ) : null}
    </div>
  )
}
