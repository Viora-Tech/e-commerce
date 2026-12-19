import type { ShopperRequest } from '@commerce/core'
import { formatAccountDate } from '@/data/account'
import { aftercareContent } from '@/data/aftercare'
import { ACCOUNT_CARD, ACCOUNT_CARD_TITLE } from '@/lib/account-classes'

type RequestStepsProps = { request: ShopperRequest; timeZone: string }

const copy = aftercareContent
type Step = ShopperRequest['steps'][number]

function label(r: ShopperRequest, key: Step['key']): string {
  if (key === 'tested' && r.testResult) return copy.tested[r.testResult]
  const words = copy.steps[key]
  return typeof words === 'string' ? words : words[r.kind]
}

function note(r: ShopperRequest, s: Step, timeZone: string): string {
  const tracking =
    s.key === 'in_transit'
      ? r.pickup.waybill
      : s.key === 'sent_back'
        ? [r.sentBack?.courier, r.sentBack?.waybill].filter(Boolean).join(' ')
        : ''
  if (s.done) {
    return [s.at ? formatAccountDate(s.at, timeZone) : '', tracking].filter(Boolean).join(' · ')
  }
  return s.key === 'sent' ? copy.trackingLater : ''
}

/** The steps of an exchange or claim: done ones filled, the rest still ahead. */
export default function RequestSteps({ request: r, timeZone }: RequestStepsProps) {
  // Render logic
  return (
    <section className={ACCOUNT_CARD} aria-labelledby="request-steps">
      <h2 id="request-steps" className={ACCOUNT_CARD_TITLE}>
        {copy.status.steps}
      </h2>
      <ol className="flex flex-col">
        {r.steps.map((s, i) => {
          const line = note(r, s, timeZone)
          const bad = s.key === 'rejected' || s.key === 'cancelled'
          return (
            <li key={s.key} className="relative flex gap-3 pb-4 last:pb-0">
              {i < r.steps.length - 1 ? (
                <span
                  aria-hidden="true"
                  className="absolute top-5 bottom-0 left-[0.28125rem] w-px bg-ck-line"
                />
              ) : null}
              <span
                aria-hidden="true"
                className={`mt-1.5! size-2.5 shrink-0 rounded-full ${s.done ? (bad ? 'bg-ck-danger' : 'bg-ck-success') : 'bg-ck-line-strong'}`}
              />
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className={`text-[0.9375rem] ${s.done ? 'text-ck-ink' : 'text-ck-muted'}`}>
                  {label(r, s.key)}
                </span>
                {line ? (
                  <span className="text-[0.8125rem] break-words text-ck-muted">{line}</span>
                ) : null}
              </span>
            </li>
          )
        })}
      </ol>
    </section>
  )
}
