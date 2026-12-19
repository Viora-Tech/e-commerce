'use client'

import { OTPInput, REGEXP_ONLY_DIGITS } from 'input-otp'
import { useEffect, useRef } from 'react'
import CheckoutCodeSlot from '@/components/checkout/checkout-code-slot'
import CheckoutIcon from '@/components/checkout/checkout-icon'
import type { CheckoutPhoneCopy } from '@/data/checkout-phone'
import { CK_PANEL } from '@/lib/checkout-classes'
import { clock, moreWays, phoneCopy } from '@/lib/checkout-phone-copy'
import type { PhoneCodeAsked, PhoneCodeMethod } from '@/lib/checkout-phone-result'
import type { CheckoutFormModel } from '@/lib/use-checkout-form'
import { PHONE_CODE_ID } from '@/lib/use-checkout-phone'
import { useCountdown } from '@/lib/use-countdown'

type CheckoutPhoneCodeProps = { ck: CheckoutFormModel }

const ERROR_ID = 'checkout-phone-code-error'
const NOTE_ID = 'checkout-phone-code-note'
const SLOTS = [0, 1, 2, 3, 4, 5]

/** "Send by SMS instead" while the code went another way; a new one by the same way after. */
const wayLabel = (
  copy: CheckoutPhoneCopy['code'],
  m: PhoneCodeMethod,
  asked: PhoneCodeAsked | null,
) =>
  m === 'whatsapp'
    ? copy.whatsappAgain
    : asked?.kind === 'sent' && asked.method === 'sms'
      ? copy.smsAgain
      : copy.smsInstead

/**
 * The code sent to the shopper's number: six boxes, the other ways to get one, and why it is
 * asked. The sixth digit checks it. The code only fills in the last address, so "Continue
 * without a code" (with the buttons, `CheckoutPhoneActions`) is there whatever happens here.
 */
export default function CheckoutPhoneCode({ ck }: CheckoutPhoneCodeProps) {
  // Hooks
  const codeRef = useRef<HTMLInputElement>(null)
  // The seconds until another code may be sent.
  const left = useCountdown(ck.phone.askedAt, ck.phone.setup?.waitSeconds ?? 0)
  // A new code, or a wrong one: back to the boxes.
  useEffect(() => {
    if (ck.phone.askedAt > 0 || ck.phone.problem) codeRef.current?.focus()
  }, [ck.phone.askedAt, ck.phone.problem])

  // Render logic
  const { asked, code, problem, busy, setup } = ck.phone
  const waiting = left > 0
  const copy = phoneCopy(setup?.locale).code
  const boxes = asked !== null && asked.kind !== 'failed' && problem !== 'locked'
  const ways = moreWays(setup?.methods ?? [], asked, problem)
  const wrong = problem === 'wrong'

  return (
    <div className="flex flex-col gap-4">
      {boxes ? (
        <div className={`${CK_PANEL} flex flex-col gap-3 p-5`}>
          <label htmlFor={PHONE_CODE_ID} className="sr-only">
            {copy.label}
          </label>
          <OTPInput
            ref={codeRef}
            id={PHONE_CODE_ID}
            maxLength={6}
            pattern={REGEXP_ONLY_DIGITS}
            inputMode="numeric"
            autoComplete="one-time-code"
            pasteTransformer={(text) => text.replace(/\D/g, '')}
            value={code}
            onChange={(next) => ck.phone.type(next, ck.afterPhone)}
            containerClassName="grid max-w-[22rem] grid-cols-6 gap-2"
            aria-invalid={wrong ? true : undefined}
            aria-describedby={wrong ? `${ERROR_ID} ${NOTE_ID}` : NOTE_ID}
          >
            {SLOTS.map((index) => (
              <CheckoutCodeSlot key={index} index={index} invalid={wrong} fluid />
            ))}
          </OTPInput>
          <div aria-live="assertive" className="empty:hidden">
            {wrong ? (
              <p
                id={ERROR_ID}
                className="flex items-start gap-2 text-[0.8125rem] leading-snug text-ck-danger"
              >
                <CheckoutIcon name="alert" className="mt-px! size-3.5 shrink-0" />
                {copy.wrong}
              </p>
            ) : null}
          </div>
        </div>
      ) : null}
      {ways.length > 0 ? (
        <div className={`${CK_PANEL} divide-y divide-ck-line`}>
          {ways.map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => ck.phone.send(m)}
              disabled={busy || waiting}
              className="flex min-h-13 w-full cursor-pointer items-center gap-3 rounded-ck bg-transparent! px-5 text-left text-[0.875rem] font-medium text-ck-ink outline-none focus-visible:[box-shadow:0_0_0_3px_var(--ck-ring)] disabled:cursor-not-allowed disabled:text-ck-muted"
            >
              <CheckoutIcon
                name={m === 'whatsapp' ? 'whatsapp' : 'chat'}
                className="size-4 shrink-0 text-ck-muted"
              />
              {wayLabel(copy, m, asked)}
              {waiting ? (
                <span aria-hidden="true" className="ms-auto! text-ck-faint tabular-nums">
                  {copy.inTime(clock(left))}
                </span>
              ) : null}
            </button>
          ))}
        </div>
      ) : null}
      <p id={NOTE_ID} role="status" className="text-[0.8125rem] leading-snug text-ck-muted">
        {boxes ? copy.note : copy.failedNote}
      </p>
    </div>
  )
}
