'use client'

import { useActionState, useId } from 'react'
import AccountError from '@/components/account/account-error'
import CheckoutIcon from '@/components/checkout/checkout-icon'
import { returnsPageContent } from '@/data/returns-page'
import {
  CK_BUTTON_PRIMARY,
  CK_INPUT,
  CK_INPUT_HEIGHT,
  CK_LABEL,
  CK_PANEL,
} from '@/lib/checkout-classes'
import { type FindState, findReturnsOrderAction } from '@/lib/returns-actions'
import ReturnsActionBar from './returns-action-bar'
import ReturnsCode from './returns-code'
import ReturnsHead from './returns-head'
import ReturnsKindCards from './returns-kind-cards'
import ReturnsLayout from './returns-layout'

const copy = returnsPageContent.find
const idle: FindState = { status: 'idle' }
const FIELD = `${CK_INPUT} ${CK_INPUT_HEIGHT}`

/**
 * Steps 1 and 2 (Figma 1418:173, 1418:231): the order number and the phone or email it was
 * placed with, then the code emailed to the order's address.
 */
export default function ReturnsFind() {
  // Hooks
  const id = useId()
  const [state, submit, pending] = useActionState(findReturnsOrderAction, idle)

  // Render logic
  if (state.status === 'sent') {
    return (
      <ReturnsLayout step={2}>
        <ReturnsCode sentTo={state.sentTo} number={state.number} itemCount={state.itemCount} />
      </ReturnsLayout>
    )
  }
  const error = state.status === 'idle' ? null : copy.errors[state.status]

  return (
    <ReturnsLayout step={1}>
      <ReturnsHead step={1} title={copy.title} body={copy.body} />
      <form action={submit} className="flex flex-col gap-5" noValidate>
        <div className={`${CK_PANEL} grid gap-4 p-5 sm:grid-cols-2`}>
          <label className="flex min-w-0 flex-col gap-2" htmlFor={`${id}-number`}>
            <span className={CK_LABEL}>{copy.number}</span>
            <input
              id={`${id}-number`}
              name="number"
              className={FIELD}
              inputMode="numeric"
              autoComplete="off"
              placeholder={copy.numberPlaceholder}
              aria-invalid={error ? true : undefined}
              required
            />
          </label>
          <label className="flex min-w-0 flex-col gap-2" htmlFor={`${id}-contact`}>
            <span className={CK_LABEL}>{copy.contact}</span>
            <input
              id={`${id}-contact`}
              name="contact"
              className={`${FIELD} wrap-anywhere`}
              autoComplete="email"
              placeholder={copy.contactPlaceholder}
              aria-invalid={error ? true : undefined}
              required
            />
          </label>
        </div>
        <AccountError message={error} />
        <ReturnsKindCards />
        <ReturnsActionBar>
          <button
            type="submit"
            className={`${CK_BUTTON_PRIMARY} whitespace-nowrap lg:w-auto`}
            disabled={pending}
            aria-busy={pending || undefined}
          >
            {pending ? (
              <CheckoutIcon
                name="spinner"
                className="size-4 animate-spin motion-reduce:animate-none"
              />
            ) : null}
            {pending ? copy.sending : copy.submit}
          </button>
          <p className="flex items-center justify-center gap-1.5 text-[0.75rem] text-ck-muted lg:justify-start">
            <CheckoutIcon name="lock" className="size-3" />
            {copy.lockNote}
          </p>
        </ReturnsActionBar>
      </form>
    </ReturnsLayout>
  )
}
