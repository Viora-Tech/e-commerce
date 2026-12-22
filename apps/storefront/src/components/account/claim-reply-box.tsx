'use client'

import { CLAIM_MESSAGE_MAX } from '@commerce/core/claim-messages'
import { useState, useTransition } from 'react'
import { claimMessagesContent } from '@/data/claim-messages'
import { CK_BUTTON_PRIMARY, CK_INPUT } from '@/lib/checkout-classes'
import { sendClaimMessageAction } from '@/lib/claim-message-actions'
import AccountError from './account-error'

type ClaimReplyBoxProps = { claimId: string; orderNumber: number; requestNumber: number }

const copy = claimMessagesContent

/** The customer's answer on a warranty claim: a message box, Send, and when we email back. */
export default function ClaimReplyBox({ claimId, orderNumber, requestNumber }: ClaimReplyBoxProps) {
  // Hooks
  const [body, setBody] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [sent, setSent] = useState(false)
  const [pending, start] = useTransition()

  // Event handlers
  const handleChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setBody(e.target.value)
    setSent(false)
  }
  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (!body.trim()) {
      setError(copy.emptyBody)
      return
    }
    start(async () => {
      const r = await sendClaimMessageAction({ claimId, orderNumber, requestNumber, body })
      if ('error' in r) {
        setError(r.error)
        setSent(false)
        return
      }
      setError(null)
      setSent(true)
      setBody('')
    })
  }

  // Render logic
  const left = CLAIM_MESSAGE_MAX - body.length

  return (
    <form className="flex flex-col gap-3" onSubmit={handleSubmit} noValidate>
      <label htmlFor="claim-reply" className="text-[0.9375rem] font-medium text-ck-ink">
        {copy.label}
      </label>
      <textarea
        id="claim-reply"
        className={`${CK_INPUT} min-h-24 py-3`}
        rows={3}
        maxLength={CLAIM_MESSAGE_MAX}
        value={body}
        placeholder={copy.placeholder}
        disabled={pending}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? 'claim-reply-error claim-reply-left' : 'claim-reply-left'}
        onChange={handleChange}
      />
      <p id="claim-reply-left" className="text-[0.8125rem] text-ck-muted" aria-live="polite">
        {copy.left(left)}
      </p>
      <AccountError id="claim-reply-error" message={error} />
      {sent ? (
        <p className="text-[0.9375rem] text-ck-success" role="status">
          {copy.sent}
        </p>
      ) : null}
      <button
        type="submit"
        className={CK_BUTTON_PRIMARY}
        disabled={pending}
        aria-busy={pending || undefined}
      >
        {pending ? copy.sending : copy.send}
      </button>
      <p className="text-center text-[0.875rem] text-ck-muted">{copy.emailNote}</p>
    </form>
  )
}
