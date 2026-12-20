'use client'

import { type Signature, signatureDrawn } from '@commerce/core/contracts'
import { type FormEvent, useRef, useState } from 'react'
import CheckoutField from '@/components/checkout/checkout-field'
import { CK_BUTTON_PRIMARY, CK_HEADING } from '@/lib/checkout-classes'
import { signContractAction } from '@/lib/contract-actions'
import type { ContractView } from '@/lib/contract-view'
import { useContractCopy } from '@/lib/use-contract-copy'
import ContractAskChange from './contract-ask-change'
import SignaturePad from './signature-pad'

type ContractSignFormProps = {
  token: string
  contract: ContractView
  locale: string
  onSigned: (signed: NonNullable<ContractView['signed']>) => void
}

/** Full name, drawn signature and the tick; Sign contract and Ask for a change stay in reach. */
export default function ContractSignForm({
  token,
  contract,
  locale,
  onSigned,
}: ContractSignFormProps) {
  // Hooks
  const { sign: copy, ask, errors } = useContractCopy(locale)
  const [name, setName] = useState('')
  const [signature, setSignature] = useState<Signature>([])
  const [agreed, setAgreed] = useState(false)
  const [tried, setTried] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [asking, setAsking] = useState(false)
  const [asked, setAsked] = useState(false)
  const form = useRef<HTMLFormElement>(null)

  // Event handlers
  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (busy) return
    setTried(true)
    setFailed(null)
    if (name.trim().length < 2) return form.current?.querySelector('input')?.focus()
    if (!signatureDrawn(signature)) {
      const note = form.current?.querySelector('#contract-signature-note')
      return note?.scrollIntoView({ block: 'nearest' })
    }
    if (!agreed) return form.current?.querySelector<HTMLInputElement>('#contract-agree')?.focus()
    setBusy(true)
    const r = await signContractAction(token, {
      name,
      signature,
      agreed: true,
      shown: contract.shown,
    }).catch(() => null)
    if (r?.ok) return onSigned(r.signed)
    setBusy(false)
    setFailed(r ? (r.message ?? errors[r.reason]) : errors.failed)
  }

  const handleAsked = () => {
    setAsking(false)
    setAsked(true)
  }

  // Render logic
  const nameError = tried && name.trim().length < 2 ? errors.name : null
  const drawError = tried && !signatureDrawn(signature) ? errors.signature : null
  const agreeError = tried && !agreed ? errors.agree : null

  return (
    <>
      <form ref={form} noValidate className="flex flex-1 flex-col gap-4" onSubmit={handleSubmit}>
        <h2 className={`${CK_HEADING} text-[1.125rem]!`}>{copy.heading}</h2>
        <CheckoutField
          id="contract-name"
          label={copy.name}
          value={name}
          maxLength={120}
          autoComplete="name"
          error={nameError}
          onChange={(e) => setName(e.target.value)}
        />
        <SignaturePad
          value={signature}
          onChange={setSignature}
          label={copy.draw}
          help={copy.drawHelp}
          clearLabel={copy.clear}
          error={drawError}
        />
        <div className="flex flex-col gap-2">
          <label className="flex cursor-pointer items-start gap-3 py-1">
            <input
              id="contract-agree"
              type="checkbox"
              checked={agreed}
              aria-invalid={agreeError ? true : undefined}
              aria-describedby={agreeError ? 'contract-agree-error' : undefined}
              onChange={(e) => setAgreed(e.target.checked)}
              className="size-5 shrink-0 scroll-mb-56 accent-ck-accent-lift"
            />
            <span>{copy.agree(contract.companyName)}</span>
          </label>
          {agreeError ? (
            <p id="contract-agree-error" className="text-[0.8125rem] text-ck-danger">
              {agreeError}
            </p>
          ) : null}
        </div>
        <div className="sticky bottom-0 -mx-4! mt-auto! flex flex-col gap-2 border-t border-ck-line bg-ck-canvas px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          {failed ? (
            <p role="alert" className="text-[0.875rem] text-ck-danger">
              {failed}
            </p>
          ) : null}
          {asked ? (
            <p role="status" className="text-[0.875rem] text-ck-success">
              {ask.sent(contract.storeName)}
            </p>
          ) : null}
          <button type="submit" disabled={busy} className={CK_BUTTON_PRIMARY}>
            {busy ? copy.signing : copy.submit}
          </button>
          <button
            type="button"
            className="h-11 cursor-pointer rounded-ck-button! bg-transparent! text-[0.9375rem]! font-medium! text-ck-ink! outline-none focus-visible:[box-shadow:0_0_0_3px_var(--ck-ring)]"
            onClick={() => setAsking(true)}
          >
            {copy.ask}
          </button>
        </div>
      </form>
      {asking ? (
        <ContractAskChange
          token={token}
          storeName={contract.storeName}
          locale={locale}
          onSent={handleAsked}
          onClose={() => setAsking(false)}
        />
      ) : null}
    </>
  )
}
