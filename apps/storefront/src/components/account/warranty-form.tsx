'use client'

import type { SavedAddress } from '@commerce/core'
import { WARRANTY_PROBLEM_LABELS, WARRANTY_PROBLEMS } from '@commerce/core/return-reasons'
import type { WarrantyProblem } from '@commerce/core/returns'
import { useState, useTransition } from 'react'
import CheckoutField from '@/components/checkout/checkout-field'
import CheckoutIcon from '@/components/checkout/checkout-icon'
import { aftercareContent } from '@/data/aftercare'
import { ACCOUNT_CARD, ACCOUNT_CARD_TITLE } from '@/lib/account-classes'
import { submitWarrantyAction } from '@/lib/aftercare-actions'
import { CK_BUTTON_PRIMARY, CK_INPUT, CK_LABEL } from '@/lib/checkout-classes'
import type { ClaimFile } from '@/lib/upload-claim-file'
import AccountError from './account-error'
import AftercareHead from './aftercare-head'
import ChoiceRow from './choice-row'
import ClaimFiles from './claim-files'
import ItemPicture from './item-picture'
import SendBackFields, { type OrderAddress, type SendBack } from './send-back-fields'

export type WarrantyFormLine = {
  id: string
  title: string
  imageUrl: string | null
  /** "Covered until 12 Dec 2028". */
  covered: string
  askSerial: boolean
}

type WarrantyFormProps = {
  orderNumber: number
  lines: WarrantyFormLine[]
  /** The delivery date is not known: the warranty counts from the order day. */
  fromOrder: boolean
  original: OrderAddress | null
  saved: SavedAddress[]
}

const copy = aftercareContent.claim
const errors = aftercareContent.errors

/** "Warranty claim": the item, what is wrong, proof, its serial number and how it comes back. */
export default function WarrantyForm({
  orderNumber,
  lines,
  fromOrder,
  original,
  saved,
}: WarrantyFormProps) {
  // Hooks
  const [pending, start] = useTransition()
  const [lineId, setLineId] = useState(lines.length === 1 ? (lines[0]?.id ?? null) : null)
  const [problem, setProblem] = useState<WarrantyProblem | null>(null)
  const [note, setNote] = useState('')
  const [files, setFiles] = useState<ClaimFile[]>([])
  const [busy, setBusy] = useState(false)
  const [serial, setSerial] = useState('')
  const [back, setBack] = useState<SendBack>({ pickup: 'courier', addressId: null })
  const [error, setError] = useState<string | null>(null)

  // Helpers
  const askSerial = lines.find((l) => l.id === lineId)?.askSerial ?? false

  // Event handlers
  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!lineId) return setError(errors.noItem)
    if (!problem) return setError(errors.noProblem)
    if (askSerial && !serial.trim()) return setError(errors.noSerial)
    setError(null)
    start(async () => {
      const r = await submitWarrantyAction({
        orderNumber,
        orderLineId: lineId,
        problem,
        note,
        photos: files.filter((f) => !f.video).map((f) => f.url),
        videoUrl: files.find((f) => f.video)?.url ?? null,
        serialNumber: askSerial ? serial : '',
        wantedPickup: back.pickup,
        addressId: back.addressId,
      })
      if (r?.error) setError(r.error)
    })
  }

  // Render logic
  return (
    <form onSubmit={handleSubmit} className="flex max-w-[40rem] flex-col gap-4 sm:gap-6">
      <AftercareHead orderNumber={orderNumber} title={copy.title} intro={copy.intro} />
      <fieldset className={ACCOUNT_CARD}>
        <legend className="sr-only">{copy.which}</legend>
        <p className={ACCOUNT_CARD_TITLE} aria-hidden="true">
          {copy.which}
        </p>
        {lines.map((l) => (
          <ChoiceRow
            key={l.id}
            name="item"
            label={l.title}
            hint={l.covered}
            picture={<ItemPicture src={l.imageUrl} />}
            checked={l.id === lineId}
            disabled={pending}
            onPick={() => setLineId(l.id)}
          />
        ))}
        {fromOrder ? <p className="text-[0.8125rem] text-ck-muted">{copy.fromOrder}</p> : null}
      </fieldset>

      <fieldset className={ACCOUNT_CARD}>
        <legend className="sr-only">{copy.wrong}</legend>
        <p className={ACCOUNT_CARD_TITLE} aria-hidden="true">
          {copy.wrong}
        </p>
        <div className="flex flex-col">
          {WARRANTY_PROBLEMS.map((p) => (
            <ChoiceRow
              key={p}
              name="problem"
              label={WARRANTY_PROBLEM_LABELS[p]}
              checked={problem === p}
              disabled={pending}
              onPick={() => setProblem(p)}
            />
          ))}
        </div>
        <label className="flex flex-col gap-2">
          <span className={CK_LABEL}>{copy.more}</span>
          <textarea
            className={`${CK_INPUT} min-h-24 py-3`}
            rows={4}
            maxLength={1000}
            value={note}
            placeholder={copy.morePlaceholder}
            disabled={pending}
            onChange={(e) => setNote(e.target.value)}
          />
        </label>
      </fieldset>

      <ClaimFiles files={files} disabled={pending} onChange={setFiles} onBusy={setBusy} />

      {askSerial ? (
        <div className={ACCOUNT_CARD}>
          <CheckoutField
            id="claim-serial"
            label={copy.serial}
            hint={copy.serialHint}
            value={serial}
            maxLength={100}
            autoComplete="off"
            onChange={(e) => setSerial(e.target.value)}
          />
        </div>
      ) : null}

      <SendBackFields
        original={original}
        saved={saved}
        value={back}
        disabled={pending}
        addressTitle={copy.addressTitle}
        onChange={setBack}
      />

      <p className="text-[0.9375rem] text-ck-muted">{copy.promise}</p>
      <AccountError message={error} />
      <button
        type="submit"
        className={CK_BUTTON_PRIMARY}
        disabled={pending || busy}
        aria-busy={pending || undefined}
      >
        {pending ? (
          <CheckoutIcon name="spinner" className="size-4 animate-spin motion-reduce:animate-none" />
        ) : null}
        {pending ? copy.submitting : copy.submit}
      </button>
    </form>
  )
}
