'use client'

import { CONTRACT_CHANGE_MAX } from '@commerce/core/contracts'
import { type FormEvent, useEffect, useRef, useState } from 'react'
import {
  CK_BUTTON_PRIMARY,
  CK_BUTTON_SECONDARY,
  CK_HEADING,
  CK_INPUT,
  CK_LABEL,
} from '@/lib/checkout-classes'
import { askContractChangeAction } from '@/lib/contract-actions'
import { useContractCopy } from '@/lib/use-contract-copy'

type ContractAskChangeProps = {
  token: string
  storeName: string
  locale: string
  onSent: () => void
  onClose: () => void
}

/** "Ask for a change": a message the store reads on the contract. */
export default function ContractAskChange({
  token,
  storeName,
  locale,
  onSent,
  onClose,
}: ContractAskChangeProps) {
  // Hooks
  const { ask: copy, errors } = useContractCopy(locale)
  const dialog = useRef<HTMLDialogElement>(null)
  const [message, setMessage] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    dialog.current?.showModal()
  }, [])

  // Event handlers
  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (busy) return
    if (!message.trim()) return setError(copy.empty)
    setBusy(true)
    setError(null)
    const r = await askContractChangeAction(token, message).catch(() => null)
    setBusy(false)
    if (r?.ok) onSent()
    else setError(r ? (r.message ?? errors[r.reason]) : errors.failed)
  }

  // Render logic
  return (
    <dialog
      ref={dialog}
      aria-labelledby="contract-ask-title"
      onClose={onClose}
      className="m-auto! w-[calc(100%-2rem)] max-w-[28rem] rounded-ck border border-ck-line bg-ck-bg p-5 text-ck-ink backdrop:bg-black/60"
    >
      <form className="flex flex-col gap-4" onSubmit={handleSubmit}>
        <h2 id="contract-ask-title" className={`${CK_HEADING} text-[1.125rem]!`}>
          {copy.heading}
        </h2>
        <p className="text-ck-muted">{copy.body(storeName)}</p>
        <div className="flex flex-col gap-2">
          <label htmlFor="contract-ask" className={CK_LABEL}>
            {copy.label}
          </label>
          <textarea
            id="contract-ask"
            rows={5}
            maxLength={CONTRACT_CHANGE_MAX}
            value={message}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? 'contract-ask-error' : undefined}
            onChange={(e) => setMessage(e.target.value)}
            className={`${CK_INPUT} py-3`}
          />
          {error ? (
            <p id="contract-ask-error" role="alert" className="text-[0.8125rem] text-ck-danger">
              {error}
            </p>
          ) : null}
        </div>
        <button type="submit" disabled={busy} className={CK_BUTTON_PRIMARY}>
          {busy ? copy.sending : copy.send}
        </button>
        <button
          type="button"
          className={CK_BUTTON_SECONDARY}
          onClick={() => dialog.current?.close()}
        >
          {copy.cancel}
        </button>
      </form>
    </dialog>
  )
}
