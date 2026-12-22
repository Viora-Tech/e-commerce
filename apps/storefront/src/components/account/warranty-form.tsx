'use client'

import type { SavedAddress } from '@commerce/core'
import { WARRANTY_PROBLEM_LABELS, WARRANTY_PROBLEMS } from '@commerce/core/return-reasons'
import type { WarrantyProblem } from '@commerce/core/returns'
import { useState, useTransition } from 'react'
import CheckoutField from '@/components/checkout/checkout-field'
import CheckoutIcon from '@/components/checkout/checkout-icon'
import { aftercareContent } from '@/data/aftercare'
import { ACCOUNT_CARD, ACCOUNT_CARD_INVALID } from '@/lib/account-classes'
import { submitWarrantyAction } from '@/lib/aftercare-actions'
import { CK_BUTTON_PRIMARY, CK_INPUT, CK_LABEL } from '@/lib/checkout-classes'
import { type ClaimGap, type ClaimProof, claimGaps } from '@/lib/claim-file-rules'
import type { ClaimFile } from '@/lib/upload-claim-file'
import AccountError from './account-error'
import AftercareHead from './aftercare-head'
import ChoiceRow from './choice-row'
import ClaimFiles from './claim-files'
import ClaimSection from './claim-section'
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
  /** The photos and video the store asks for (Settings → Returns → Warranty claims). */
  proof: ClaimProof
}

const copy = aftercareContent.claim

/** The card each missing part sits in, so "Send claim" can scroll to it. */
const CARD: Record<ClaimGap, string> = {
  item: 'claim-item',
  problem: 'claim-problem',
  note: 'claim-problem',
  media: 'claim-media',
  serial: 'claim-serial',
}

/** Brings the first empty card into view and puts the cursor in it. */
function showGap(gap: ClaimGap) {
  const card = document.getElementById(CARD[gap])
  if (!card) return
  const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  card.scrollIntoView({ behavior: still ? 'auto' : 'smooth', block: 'start' })
  const target =
    gap === 'note'
      ? document.getElementById('claim-note')
      : card.querySelector<HTMLElement>('input:not(:disabled), textarea, button')
  target?.focus({ preventScroll: true })
}

/**
 * "Warranty claim": the item, what is wrong, proof, its serial number and how it comes back. On
 * a wide screen the claim sits on the left and the pickup and button on the right, as on the
 * order page. "Send claim" with parts left empty marks each card in red and says what it needs.
 */
export default function WarrantyForm({
  orderNumber,
  lines,
  fromOrder,
  original,
  saved,
  proof,
}: WarrantyFormProps) {
  // Hooks
  const [pending, start] = useTransition()
  const [lineId, setLineId] = useState(lines.length === 1 ? (lines[0]?.id ?? null) : null)
  const [problem, setProblem] = useState<WarrantyProblem | null>(null)
  const [note, setNote] = useState('')
  const [files, setFiles] = useState<ClaimFile[]>([])
  const [links, setLinks] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [serial, setSerial] = useState('')
  const [back, setBack] = useState<SendBack>({ pickup: 'courier', addressId: null })
  const [tried, setTried] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Helpers
  const serialAsked = () => lines.find((l) => l.id === lineId)?.askSerial ?? false
  const gapsNow = () =>
    claimGaps({
      lineId,
      problem,
      note,
      askSerial: serialAsked(),
      serial,
      photos: files.filter((f) => !f.video).length,
      video: files.some((f) => f.video),
      links: links.length,
      proof,
    })

  // Event handlers
  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    setTried(true)
    const found = gapsNow()
    if (found[0]) return showGap(found[0])
    if (!lineId || !problem) return
    setError(null)
    start(async () => {
      const r = await submitWarrantyAction({
        orderNumber,
        orderLineId: lineId,
        problem,
        note,
        photos: files.filter((f) => !f.video).map((f) => f.url),
        videoUrl: files.find((f) => f.video)?.url ?? null,
        links,
        serialNumber: serialAsked() ? serial : '',
        wantedPickup: back.pickup,
        addressId: back.addressId,
      })
      if (r?.error) setError(r.error)
    })
  }

  // Render logic
  // Once "Send claim" was pressed, each mark clears as soon as its part is filled.
  const askSerial = serialAsked()
  const gaps = tried ? gapsNow() : []
  const missing = new Set<ClaimGap>(gaps)
  const noteError = missing.has('note') ? copy.gaps.note : null

  return (
    <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-4 sm:gap-6">
      <AftercareHead orderNumber={orderNumber} title={copy.title} intro={copy.intro} />
      <div className="grid items-start gap-4 sm:gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="flex min-w-0 flex-col gap-4 sm:gap-6">
          <ClaimSection
            id={CARD.item}
            title={copy.which}
            group
            error={missing.has('item') ? copy.gaps.item : null}
          >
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
          </ClaimSection>

          <ClaimSection
            id={CARD.problem}
            title={copy.wrong}
            group
            error={missing.has('problem') ? copy.gaps.problem : null}
            invalid={noteError !== null}
          >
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
            <label className="flex flex-col gap-2" htmlFor="claim-note">
              <span className={CK_LABEL}>{copy.more}</span>
              <textarea
                id="claim-note"
                className={`${CK_INPUT} min-h-24 py-3`}
                rows={4}
                maxLength={1000}
                required
                aria-required
                aria-invalid={noteError ? true : undefined}
                aria-describedby={noteError ? 'claim-note-error' : undefined}
                value={note}
                placeholder={copy.morePlaceholder}
                disabled={pending}
                onChange={(e) => setNote(e.target.value)}
              />
            </label>
            <AccountError id="claim-note-error" message={noteError} />
          </ClaimSection>

          <ClaimFiles
            files={files}
            links={links}
            disabled={pending}
            missing={missing.has('media') ? copy.gaps.media(proof.photos, proof.video) : null}
            onChange={setFiles}
            onLinks={setLinks}
            onBusy={setBusy}
          />

          {askSerial ? (
            <div
              id={CARD.serial}
              className={`${ACCOUNT_CARD} scroll-mt-6 ${missing.has('serial') ? ACCOUNT_CARD_INVALID : ''}`}
            >
              <CheckoutField
                id="claim-serial-number"
                label={copy.serial}
                hint={copy.serialHint}
                error={missing.has('serial') ? copy.gaps.serial : null}
                value={serial}
                maxLength={100}
                autoComplete="off"
                required
                onChange={(e) => setSerial(e.target.value)}
              />
            </div>
          ) : null}
        </div>

        <div className="flex min-w-0 flex-col gap-4 sm:gap-6 lg:sticky lg:top-6">
          <SendBackFields
            original={original}
            saved={saved}
            value={back}
            disabled={pending}
            addressTitle={copy.addressTitle}
            onChange={setBack}
          />
          <p className="text-[0.9375rem] text-ck-muted">{copy.promise}</p>
          <AccountError message={gaps.length > 0 ? copy.gapsSummary(gaps.length) : error} />
          <button
            type="submit"
            className={`${CK_BUTTON_PRIMARY} w-full`}
            disabled={pending || busy}
            aria-busy={pending || undefined}
          >
            {pending ? (
              <CheckoutIcon
                name="spinner"
                className="size-4 animate-spin motion-reduce:animate-none"
              />
            ) : null}
            {pending ? copy.submitting : copy.submit}
          </button>
        </div>
      </div>
    </form>
  )
}
