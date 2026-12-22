import CheckoutIcon from '@/components/checkout/checkout-icon'
import { returnsPageContent } from '@/data/returns-page'
import { CK_BUTTON_PRIMARY, CK_CARD } from '@/lib/checkout-classes'
import type { ReturnsKind } from '@/lib/returns-choices'
import ReturnsActionBar from './returns-action-bar'
import ReturnsHead from './returns-head'

type ReturnsDoneProps = {
  kind: ReturnsKind
  /** "R-14". */
  label: string
  /** Where the request stands now: `requested`, or `approved` when the shop's rule took it. */
  status: string
}

const copy = returnsPageContent.done

/** Step 6 (Figma 1418:423): sent, what happens next, and the way back to the shop. */
export default function ReturnsDone({ kind, label, status }: ReturnsDoneProps) {
  // Render logic
  const approved = status !== 'requested'
  const steps = [
    { key: 'sent', ...copy.steps.sent, done: true },
    { key: 'review', ...copy.steps.review, done: approved },
    { key: 'pickup', ...copy.steps.pickup, done: false },
    { key: kind, ...copy.steps[kind], done: false },
  ]

  return (
    <div className="flex flex-col gap-5">
      <span className="flex size-20 items-center justify-center self-center rounded-full bg-ck-success-soft text-ck-success lg:self-start">
        <CheckoutIcon name="check" className="size-9" />
      </span>
      <ReturnsHead step={6} title={copy.title} body={copy.body} />
      <ol className={`${CK_CARD} flex flex-col p-5`}>
        {steps.map((s, i) => (
          <li key={s.key} className="flex gap-3.5">
            <span className="flex flex-col items-center">
              <span
                className={`mt-0.5 size-3.5 shrink-0 rounded-full ${s.done ? 'bg-ck-success' : 'bg-ck-line-strong'}`}
              />
              {i < steps.length - 1 ? <span className="w-0.5 flex-1 bg-ck-line" /> : null}
            </span>
            <span className="flex flex-col pb-4">
              <span className="text-[0.9375rem] font-semibold">
                {s.key === 'review' && approved ? copy.approved : s.title}
              </span>
              <span className="text-[0.75rem] text-ck-muted">{s.body}</span>
            </span>
          </li>
        ))}
      </ol>
      <p className="text-[0.8125rem] text-ck-muted">{copy.label(label)}</p>
      <ReturnsActionBar>
        <a href="/" className={`${CK_BUTTON_PRIMARY} whitespace-nowrap no-underline lg:w-auto`}>
          {copy.back}
        </a>
      </ReturnsActionBar>
    </div>
  )
}
