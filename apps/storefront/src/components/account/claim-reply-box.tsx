'use client'

import { CLAIM_MESSAGE_MAX } from '@commerce/core/claim-messages'
import { useState, useTransition } from 'react'
import CheckoutIcon from '@/components/checkout/checkout-icon'
import { claimMessagesContent } from '@/data/claim-messages'
import { CK_INPUT } from '@/lib/checkout-classes'
import { sendClaimMessageAction } from '@/lib/claim-message-actions'
import AccountError from './account-error'
import ClaimSendIcon from './claim-send-icon'

type ClaimReplyBoxProps = { claimId: string; orderNumber: number; requestNumber: number }

const copy = claimMessagesContent

const isEmpty = (s: string) => !s.trim()

/**
 * The customer's answer on a warranty claim, as a chat reply bar: the message box and a round Send
 * button. Enter sends, Shift and Enter starts a new line; under it, when we email back and how many
 * characters are left.
 */
export default function ClaimReplyBox({ claimId, orderNumber, requestNumber }: ClaimReplyBoxProps) {
  // Hooks
  const [body, setBody] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [sent, setSent] = useState(false)
  const [pending, start] = useTransition()

  // Helpers
  const send = () => {
    if (isEmpty(body)) {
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

  // Event handlers
  const handleChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setBody(e.target.value)
    setSent(false)
  }
  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    // Enter while typing Hindi with an input method picks a word; it must not send.
    if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return
    e.preventDefault()
    if (!pending && !isEmpty(body)) send()
  }
  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (!pending) send()
  }

  // Render logic
  const left = CLAIM_MESSAGE_MAX - body.length
  const empty = isEmpty(body)

  return (
    <form className="flex flex-col gap-2" onSubmit={handleSubmit} noValidate>
      <div className="flex items-end gap-2.5">
        <label htmlFor="claim-reply" className="sr-only">
          {copy.label}
        </label>
        <textarea
          id="claim-reply"
          className={`${CK_INPUT} field-sizing-content max-h-40 min-h-12 min-w-0 flex-1 resize-none rounded-[1.5rem]! px-4.5! py-3 leading-[1.45]`}
          rows={1}
          maxLength={CLAIM_MESSAGE_MAX}
          value={body}
          placeholder={copy.placeholder}
          disabled={pending}
          aria-invalid={error ? true : undefined}
          aria-describedby={
            error
              ? 'claim-reply-error claim-reply-left claim-reply-hint'
              : 'claim-reply-left claim-reply-hint'
          }
          onChange={handleChange}
          onKeyDown={handleKeyDown}
        />
        <button
          type="submit"
          aria-label={pending ? copy.sending : copy.send}
          className="flex size-12 shrink-0 items-center justify-center rounded-full! bg-ck-button! text-ck-button-ink! outline-none touch-manipulation transition-[filter,scale,opacity] duration-(--duration-press) ease-out hover:brightness-[1.08] active:scale-(--motion-press-scale) focus-visible:[box-shadow:0_0_0_3px_var(--ck-ring)] disabled:cursor-not-allowed disabled:opacity-55 disabled:hover:brightness-100 disabled:active:scale-100 motion-reduce:transition-none"
          disabled={pending || empty}
          aria-busy={pending || undefined}
        >
          {pending ? (
            <CheckoutIcon
              name="spinner"
              className="size-5 animate-spin motion-reduce:animate-none"
            />
          ) : (
            <ClaimSendIcon />
          )}
        </button>
      </div>
      <p id="claim-reply-hint" className="sr-only">
        {copy.enterHint}
      </p>
      <AccountError id="claim-reply-error" message={error} />
      {sent ? (
        <p className="px-2 text-[0.875rem] text-ck-success" role="status">
          {copy.sent}
        </p>
      ) : null}
      <div className="flex flex-wrap justify-between gap-x-4 gap-y-1 px-2 text-[0.8125rem] text-ck-muted">
        <p>{copy.emailNote}</p>
        <p id="claim-reply-left" aria-live="polite">
          {copy.left(left)}
        </p>
      </div>
    </form>
  )
}
