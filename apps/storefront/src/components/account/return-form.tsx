'use client'

import { returnReasonLabel } from '@commerce/core/return-reasons'
import type { LineEligibility, ReturnPreference } from '@commerce/core/returns'
import { useState, useTransition } from 'react'
import CheckoutIcon from '@/components/checkout/checkout-icon'
import CheckoutSelect from '@/components/checkout/checkout-select'
import { returnReasonLabels, returnsContent } from '@/data/returns'
import { CK_BUTTON_PRIMARY, CK_INPUT, CK_LABEL } from '@/lib/checkout-classes'
import { submitReturnAction } from '@/lib/return-actions'
import { returnProofGaps } from '@/lib/return-rules'
import AccountError from './account-error'
import AftercareHead from './aftercare-head'
import ChoiceRow from './choice-row'
import ClaimSection from './claim-section'
import ItemPicture from './item-picture'
import ReturnOutcome from './return-outcome'
import ReturnPhotos from './return-photos'

export type ReturnFormLine = {
  id: string
  title: string
  variantTitle: string | null
  imageUrl: string | null
  returnable: number
  why: LineEligibility['why']
  /** Other variants of the same product the shopper can swap to (empty without exchanges). */
  swaps: { variantId: string; title: string }[]
}

type ReturnFormProps = {
  orderNumber: number
  closesLabel: string
  lines: ReturnFormLine[]
  /** Built-in codes, then the store's own as `custom:<words>`. */
  reasons: string[]
  /** The store takes exchanges for another variant. */
  exchanges: boolean
  /** Swaps have their own form, so the line asking for one in the note is left out. */
  hasSwapForm?: boolean
}

type ReturnGap = 'items' | 'reason' | 'note' | 'swap' | 'photos'

const copy = returnsContent.form

/** The card each missing part sits in, so "Send return request" can scroll to it. */
const CARD: Record<ReturnGap, string> = {
  items: 'return-items',
  reason: 'return-reason',
  note: 'return-reason',
  swap: 'return-outcome',
  photos: 'return-photos',
}

/** Brings the first empty card into view and puts the cursor on its first choice. */
function showGap(gap: ReturnGap) {
  const card = document.getElementById(CARD[gap])
  if (!card) return
  const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  card.scrollIntoView({ behavior: still ? 'auto' : 'smooth', block: 'start' })
  const target =
    gap === 'note'
      ? document.getElementById('return-note')
      : (card.querySelector<HTMLElement>('[role="checkbox"]:not([data-disabled])') ??
        card.querySelector<HTMLElement>('input:not(:disabled), button'))
  target?.focus({ preventScroll: true })
}

/**
 * The shopper's return request: items and how many, a reason, what happened and at least one photo. Drawn like the
 * warranty claim: the choices on the left, photos and Send in a column that stays in view on wide
 * screens. Send with parts left empty marks each card in red and says what it needs.
 */
export default function ReturnForm({
  orderNumber,
  closesLabel,
  lines,
  reasons,
  exchanges,
  hasSwapForm = false,
}: ReturnFormProps) {
  // Hooks
  const [pending, start] = useTransition()
  const [qty, setQty] = useState<Record<string, number>>({})
  const [reason, setReason] = useState<string | null>(null)
  const [note, setNote] = useState('')
  const [photos, setPhotos] = useState<string[]>([])
  const [error, setError] = useState<string | null>(null)
  const [preference, setPreference] = useState<ReturnPreference>('refund')
  const [swaps, setSwaps] = useState<Record<string, string>>({})
  const [tried, setTried] = useState(false)

  // Helpers
  const pickedLines = () =>
    Object.entries(qty)
      .filter(([, n]) => n > 0)
      .map(([orderLineId, quantity]) => ({ orderLineId, quantity }))
  const exchangeLines = () =>
    pickedLines().flatMap((l) => {
      const variantId = swaps[l.orderLineId]
      return variantId ? [{ orderLineId: l.orderLineId, variantId }] : []
    })
  const gapsNow = (): ReturnGap[] => {
    const found: ReturnGap[] = []
    if (pickedLines().length === 0) found.push('items')
    if (!reason) found.push('reason')
    const proof = returnProofGaps({ note, photos: photos.length })
    if (proof.includes('note')) found.push('note')
    if (exchanges && preference === 'exchange' && exchangeLines().length === 0) found.push('swap')
    if (proof.includes('photos')) found.push('photos')
    return found
  }

  // Event handlers
  const handleToggle = (line: ReturnFormLine, on: boolean) =>
    setQty((q) => ({ ...q, [line.id]: on ? line.returnable : 0 }))

  const handleQty = (id: string, value: number) => setQty((q) => ({ ...q, [id]: value }))

  const handleSwap = (lineId: string, variantId: string) =>
    setSwaps((s) => ({ ...s, [lineId]: variantId }))

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    setTried(true)
    const found = gapsNow()
    if (found[0]) return showGap(found[0])
    if (!reason) return
    setError(null)
    start(async () => {
      const r = await submitReturnAction({
        orderNumber,
        lines: pickedLines(),
        reason,
        note,
        photos,
        preference,
        exchange: exchangeLines(),
      })
      if (r?.error) setError(r.error)
    })
  }

  // Render logic
  // Once Send was pressed, each mark clears as soon as its part is filled.
  const gaps = tried ? gapsNow() : []
  const missing = new Set<ReturnGap>(gaps)
  const noteError = missing.has('note') ? copy.gaps.note : null

  return (
    <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-4 sm:gap-6">
      <AftercareHead
        orderNumber={orderNumber}
        title={copy.title(orderNumber)}
        intro={copy.intro(closesLabel)}
      />
      <div className="grid items-start gap-4 sm:gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="flex min-w-0 flex-col gap-4 sm:gap-6">
          <ClaimSection
            id={CARD.items}
            title={copy.itemsHeading}
            group
            error={missing.has('items') ? copy.gaps.items : null}
          >
            <ul className="flex flex-col divide-y divide-ck-line">
              {lines.map((l) => {
                const n = qty[l.id] ?? 0
                const can = l.returnable > 0
                const hint = [
                  l.variantTitle,
                  !can && l.why !== 'ok' ? copy.notReturnable[l.why] : null,
                ]
                  .filter(Boolean)
                  .join(' · ')
                return (
                  <li
                    key={l.id}
                    className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
                  >
                    <ChoiceRow
                      multiple
                      name="items"
                      label={l.title}
                      hint={hint || undefined}
                      picture={<ItemPicture src={l.imageUrl} />}
                      checked={n > 0}
                      disabled={!can || pending}
                      onPick={(on) => handleToggle(l, on)}
                    />
                    {can && l.returnable > 1 && n > 0 ? (
                      <div className="w-24 shrink-0">
                        <CheckoutSelect
                          id={`return-qty-${l.id}`}
                          label={copy.quantity}
                          value={String(n)}
                          options={Array.from(
                            { length: l.returnable },
                            (_, i) => [String(i + 1), String(i + 1)] as const,
                          )}
                          onChange={(v) => handleQty(l.id, Number(v))}
                        />
                      </div>
                    ) : null}
                  </li>
                )
              })}
            </ul>
          </ClaimSection>

          <ClaimSection
            id={CARD.reason}
            title={copy.reasonHeading}
            group
            error={missing.has('reason') ? copy.gaps.reason : null}
            invalid={noteError !== null}
          >
            <div className="flex flex-col">
              {reasons.map((r) => (
                <ChoiceRow
                  key={r}
                  name="reason"
                  label={returnReasonLabel(r, returnReasonLabels)}
                  checked={reason === r}
                  disabled={pending}
                  onPick={() => setReason(r)}
                />
              ))}
            </div>
            <label className="flex flex-col gap-2" htmlFor="return-note">
              <span className={CK_LABEL}>{copy.noteLabel}</span>
              <textarea
                id="return-note"
                className={`${CK_INPUT} min-h-24 py-3`}
                rows={4}
                maxLength={1000}
                required
                aria-required
                aria-invalid={noteError ? true : undefined}
                aria-describedby={noteError ? 'return-note-error' : undefined}
                value={note}
                placeholder={copy.notePlaceholder}
                disabled={pending}
                onChange={(e) => setNote(e.target.value)}
              />
            </label>
            <AccountError id="return-note-error" message={noteError} />
            {exchanges || hasSwapForm ? null : (
              <p className="text-[0.8125rem] text-ck-muted">{copy.exchangeNote}</p>
            )}
          </ClaimSection>

          {exchanges ? (
            <ReturnOutcome
              id={CARD.swap}
              lines={lines.filter((l) => (qty[l.id] ?? 0) > 0)}
              preference={preference}
              swaps={swaps}
              disabled={pending}
              error={missing.has('swap') ? copy.gaps.swap : null}
              onPreference={setPreference}
              onSwap={handleSwap}
            />
          ) : null}
        </div>

        <div className="flex min-w-0 flex-col gap-4 sm:gap-6 lg:sticky lg:top-6">
          <ReturnPhotos
            id={CARD.photos}
            photos={photos}
            missing={missing.has('photos') ? copy.gaps.photos : null}
            onChange={setPhotos}
            disabled={pending}
          />
          <AccountError message={gaps.length > 0 ? copy.gapsSummary(gaps.length) : error} />
          <button
            type="submit"
            className={`${CK_BUTTON_PRIMARY} w-full`}
            disabled={pending}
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
