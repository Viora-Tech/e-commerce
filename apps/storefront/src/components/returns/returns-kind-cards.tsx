import type { CheckoutIconName } from '@/components/checkout/checkout-icon'
import CheckoutIcon from '@/components/checkout/checkout-icon'
import { returnsPageContent } from '@/data/returns-page'

const copy = returnsPageContent.find.kinds

const KINDS: { key: keyof typeof copy; icon: CheckoutIconName }[] = [
  { key: 'refund', icon: 'refresh' },
  { key: 'exchange', icon: 'arrow' },
  { key: 'warranty', icon: 'shield' },
]

/** What the page can do, before the order is found: a list on phones, three cards on desktop. */
export default function ReturnsKindCards() {
  // Render logic
  return (
    <ul className="flex flex-col gap-3 sm:grid sm:grid-cols-3 sm:gap-3">
      {KINDS.map((k) => (
        <li
          key={k.key}
          className={`flex items-center gap-3 sm:flex-col sm:items-start sm:gap-2 sm:p-4 sm:rounded-[calc(var(--ck-radius)*1.2)] sm:bg-ck-bg sm:[box-shadow:var(--ck-section-shadow)]`}
        >
          <span className="flex size-8.5 shrink-0 items-center justify-center rounded-ck bg-ck-accent-soft text-ck-accent-lift">
            <CheckoutIcon name={k.icon} className="size-4.5" />
          </span>
          <span className="flex min-w-0 flex-col">
            <span className="text-[0.875rem] font-medium sm:font-semibold">
              {copy[k.key].title}
            </span>
            <span className="text-[0.75rem] text-ck-muted">{copy[k.key].body}</span>
          </span>
        </li>
      ))}
    </ul>
  )
}
