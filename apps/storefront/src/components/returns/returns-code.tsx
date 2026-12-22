'use client'

import { useEffect, useState, useTransition } from 'react'
import AccountError from '@/components/account/account-error'
import CheckoutIcon from '@/components/checkout/checkout-icon'
import { returnsPageContent } from '@/data/returns-page'
import { ACCOUNT_LINK } from '@/lib/account-classes'
import { CK_BUTTON_PRIMARY, CK_INPUT, CK_LABEL, CK_PANEL } from '@/lib/checkout-classes'
import { resendReturnsCodeAction, verifyReturnsCodeAction } from '@/lib/returns-actions'
import ReturnsActionBar from './returns-action-bar'
import ReturnsHead from './returns-head'

type ReturnsCodeProps = {
  /** "a••••@gmail.com". */
  sentTo: string
  number: number
  itemCount: number
}

const copy = returnsPageContent.code
/** As the sign-in form: a new code is refused for 30 seconds (`LOGIN_CODE_RESEND_MS`). */
const RESEND_SECONDS = 30
const ERROR_ID = 'returns-code-error'

/** Step 2 (Figma 1418:231): the order it is for and one field for the six digits. */
export default function ReturnsCode({ sentTo, number, itemCount }: ReturnsCodeProps) {
  // Hooks
  const [code, setCode] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [wait, setWait] = useState(RESEND_SECONDS)
  const [pending, start] = useTransition()
  useEffect(() => {
    if (wait <= 0) return
    const t = setTimeout(() => setWait((s) => s - 1), 1000)
    return () => clearTimeout(t)
  }, [wait])

  // Event handlers
  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (code.length !== 6 || pending) return
    setError(null)
    start(async () => {
      const r = await verifyReturnsCodeAction(code)
      if (r?.error) setError(r.error)
    })
  }
  const handleResend = () => {
    setError(null)
    setWait(RESEND_SECONDS)
    start(async () => {
      const r = await resendReturnsCodeAction()
      if (r?.error) setError(r.error)
    })
  }

  // Render logic
  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-5" noValidate>
      <ReturnsHead step={2} title={copy.title} body={copy.sentTo(sentTo)} />
      <div className={`${CK_PANEL} flex flex-col gap-4 p-5`}>
        <div className="flex items-center gap-3">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-ck bg-ck-accent-soft text-ck-accent-lift">
            <CheckoutIcon name="mail" className="size-5" />
          </span>
          <span className="flex min-w-0 flex-col">
            <span className="text-[0.9375rem] font-semibold">{copy.order(number)}</span>
            {itemCount > 0 ? (
              <span className="text-[0.75rem] text-ck-muted">{copy.items(itemCount)}</span>
            ) : null}
          </span>
        </div>
        <label className="flex flex-col gap-2" htmlFor="returns-code">
          <span className={CK_LABEL}>{copy.label}</span>
          <input
            id="returns-code"
            name="code"
            className={`${CK_INPUT} h-14 font-mono text-[1.25rem]! tracking-[0.5em] slashed-zero`}
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            value={code}
            // biome-ignore lint/a11y/noAutofocus: the shopper just asked for this code.
            autoFocus
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? ERROR_ID : undefined}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
          />
        </label>
      </div>
      <AccountError id={ERROR_ID} message={error} />
      <p className="flex flex-wrap items-center gap-x-2 text-[0.8125rem] text-ck-muted">
        {wait > 0 ? (
          <span>{copy.resendIn(wait)}</span>
        ) : (
          <button type="button" className={ACCOUNT_LINK} onClick={handleResend} disabled={pending}>
            {copy.resend}
          </button>
        )}
        <span aria-hidden="true">·</span>
        <span>{copy.wrongEmail}</span>
      </p>
      <ReturnsActionBar>
        <button
          type="submit"
          className={`${CK_BUTTON_PRIMARY} whitespace-nowrap`}
          disabled={pending || code.length !== 6}
          aria-busy={pending || undefined}
        >
          {pending ? (
            <CheckoutIcon
              name="spinner"
              className="size-4 animate-spin motion-reduce:animate-none"
            />
          ) : null}
          {pending ? copy.checking : copy.submit}
        </button>
      </ReturnsActionBar>
    </form>
  )
}
