import CheckoutIcon from '@/components/checkout/checkout-icon'
import { returnsPageContent } from '@/data/returns-page'
import { CK_CARD } from '@/lib/checkout-classes'

type ReturnsRailProps = {
  /** 1 to 6; steps before it are ticked. */
  step: number
}

const copy = returnsPageContent

/** The desktop step list on the left (Figma 1420:163), with "Need help?" under it. */
export default function ReturnsRail({ step }: ReturnsRailProps) {
  // Render logic
  return (
    <aside className="hidden flex-col gap-8 lg:flex">
      <nav aria-label={copy.railHeading} className="flex flex-col gap-4">
        <p className="text-[0.75rem] font-semibold text-ck-accent-lift">{copy.railHeading}</p>
        <ol className="flex flex-col gap-4">
          {copy.steps.map((label, i) => {
            const n = i + 1
            const done = n < step
            const now = n === step
            return (
              <li
                key={label}
                className="flex items-center gap-3"
                aria-current={now ? 'step' : undefined}
              >
                <span
                  className={`flex size-6 shrink-0 items-center justify-center rounded-full border text-[0.6875rem] font-semibold ${done ? 'border-ck-accent bg-ck-accent text-ck-accent-ink' : now ? 'border-ck-accent-lift text-ck-accent-lift' : 'border-ck-line-strong text-ck-muted'}`}
                >
                  {done ? <CheckoutIcon name="check" className="size-3.5" /> : n}
                </span>
                <span
                  className={`text-[0.875rem] ${now ? 'font-semibold text-ck-ink' : 'text-ck-muted'}`}
                >
                  {label}
                </span>
              </li>
            )
          })}
        </ol>
      </nav>
      <div className={`${CK_CARD} flex flex-col gap-1 p-4`}>
        <p className="text-[0.8125rem] font-semibold">{copy.help.title}</p>
        <p className="text-[0.75rem] leading-snug text-ck-muted">{copy.help.body}</p>
      </div>
    </aside>
  )
}
