'use client'

import type { WarrantyProblem } from '@commerce/core/returns'
import { useState, useTransition } from 'react'
import AccountError from '@/components/account/account-error'
import CheckoutIcon from '@/components/checkout/checkout-icon'
import { returnsPageContent } from '@/data/returns-page'
import { ACCOUNT_LINK } from '@/lib/account-classes'
import { CK_BUTTON_PRIMARY } from '@/lib/checkout-classes'
import { leaveReturnsOrderAction, sendReturnsRequestAction } from '@/lib/returns-actions'
import type { ReturnsOrderView } from '@/lib/returns-choices'
import { canPick, kindsFor } from '@/lib/returns-choices'
import { draftProblem, emptyDraft, linesOf, type ReturnsDraft } from '@/lib/returns-draft'
import ReturnsActionBar from './returns-action-bar'
import ReturnsDone from './returns-done'
import ReturnsHead from './returns-head'
import ReturnsItemList from './returns-item-list'
import ReturnsLayout from './returns-layout'
import ReturnsReview from './returns-review'
import ReturnsSummary from './returns-summary'
import ReturnsWhat from './returns-what'

type ReturnsFlowProps = {
  view: ReturnsOrderView
  /** Opened from the shopper's own account: no "Use another order". */
  signedIn: boolean
}

type Step = 3 | 4 | 5 | 6

const copy = returnsPageContent

/** Steps 3 to 6 for an order this browser may act on: items, what to do, review, sent. */
export default function ReturnsFlow({ view, signedIn }: ReturnsFlowProps) {
  // Hooks
  const [step, setStep] = useState<Step>(3)
  const [picked, setPicked] = useState<string[]>(() => {
    const able = view.items.filter(canPick)
    return able.length === 1 && able[0] ? [able[0].lineId] : []
  })
  const [draft, setDraft] = useState<ReturnsDraft>(emptyDraft)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [sent, setSent] = useState<{ label: string; status: string } | null>(null)
  const [pending, start] = useTransition()

  // Event handlers
  const handleToggle = (lineId: string, on: boolean) => {
    const next = on ? [...picked, lineId] : picked.filter((x) => x !== lineId)
    setPicked(next)
    const still = kindsFor(view.items.filter((i) => next.includes(i.lineId)))
    if (draft.kind && !still.includes(draft.kind)) setDraft({ ...draft, kind: null })
  }
  const handleDraft = (patch: Partial<ReturnsDraft>) => {
    setError(null)
    setDraft({ ...draft, ...patch })
  }
  const handleBack = () => {
    setError(null)
    setStep(step === 5 ? 4 : 3)
  }
  const handleNext = () => {
    setError(null)
    if (step === 3) {
      if (kinds.length === 1 && !draft.kind) setDraft({ ...draft, kind: kinds[0] ?? null })
      return setStep(4)
    }
    if (step === 4) {
      const problem = draftProblem(draft, items, view.videoReasons)
      if (problem) return setError(copy.what.errors[problem])
      return setStep(5)
    }
    if (!draft.kind) return
    const kind = draft.kind
    start(async () => {
      const r = await sendReturnsRequestAction({
        orderNumber: view.number,
        kind,
        lines: linesOf(kind, items),
        reason: draft.reason,
        problem: (draft.problem || null) as WarrantyProblem | null,
        variantId: draft.variantId || null,
        serialNumber: draft.serial,
        note: draft.note,
        photos: draft.files.filter((f) => !f.video).map((f) => f.url),
        videoUrl: draft.files.find((f) => f.video)?.url ?? null,
      })
      if (!r.ok) return setError(r.error)
      setSent({ label: r.label, status: r.status })
      setStep(6)
    })
  }

  // Early returns
  if (step === 6 && sent && draft.kind) {
    return (
      <ReturnsLayout step={6}>
        <ReturnsDone kind={draft.kind} label={sent.label} status={sent.status} />
      </ReturnsLayout>
    )
  }

  // Render logic
  const items = view.items.filter((i) => picked.includes(i.lineId))
  const kinds = kindsFor(items)

  const titles = { 3: copy.pick.title, 4: copy.what.title, 5: copy.review.title } as const
  const first = items[0]
  const body =
    step === 3
      ? copy.pick.orderLine(view.number, view.deliveredLabel)
      : step === 4 && first
        ? [first.title, first.variantTitle].filter(Boolean).join(' · ')
        : null
  const label =
    step === 3
      ? picked.length > 0
        ? copy.pick.continue(picked.length)
        : copy.pick.continueNone
      : step === 4
        ? copy.what.continue
        : pending
          ? copy.review.sending
          : copy.review.submit
  const nothing = !view.items.some(canPick)
  const aside = step === 4 ? <ReturnsSummary view={view} picked={items} draft={draft} /> : null

  return (
    <ReturnsLayout step={step} aside={aside}>
      {step > 3 ? (
        <button type="button" className={`${ACCOUNT_LINK} -my-2 self-start`} onClick={handleBack}>
          <CheckoutIcon name="back" className="size-3.5" />
          {copy.code.back}
        </button>
      ) : null}
      <ReturnsHead step={step} title={titles[step as 3 | 4 | 5]} body={body} />
      {step === 3 ? (
        <>
          <ReturnsItemList items={view.items} picked={picked} onToggle={handleToggle} />
          <p className="text-[0.8125rem] text-ck-muted">
            {nothing ? copy.pick.nothing : copy.pick.note}
          </p>
        </>
      ) : null}
      {step === 4 ? (
        <ReturnsWhat
          view={view}
          picked={items}
          kinds={kinds}
          draft={draft}
          disabled={pending}
          onDraft={handleDraft}
          onBusy={setBusy}
        />
      ) : null}
      {step === 5 ? <ReturnsReview view={view} picked={items} draft={draft} /> : null}
      <AccountError message={error} />
      <ReturnsActionBar>
        <button
          type="button"
          className={`${CK_BUTTON_PRIMARY} whitespace-nowrap`}
          disabled={pending || busy || items.length === 0}
          aria-busy={pending || undefined}
          onClick={handleNext}
        >
          {pending ? (
            <CheckoutIcon
              name="spinner"
              className="size-4 animate-spin motion-reduce:animate-none"
            />
          ) : null}
          {label}
        </button>
      </ReturnsActionBar>
      {step === 3 && !signedIn ? (
        <form action={leaveReturnsOrderAction}>
          <button type="submit" className={ACCOUNT_LINK}>
            {copy.pick.otherOrder}
          </button>
        </form>
      ) : null}
    </ReturnsLayout>
  )
}
