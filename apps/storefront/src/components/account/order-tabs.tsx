import Link from 'next/link'
import { accountOrdersContent } from '@/data/account-orders'
import type { OrderTab } from '@/lib/order-card-state'

type OrderTabsProps = {
  current: OrderTab
  counts: Record<OrderTab, number>
}

const copy = accountOrdersContent

const TABS: { id: OrderTab; href: string }[] = [
  { id: 'active', href: '/account' },
  { id: 'completed', href: '/account?tab=completed' },
]

/**
 * Active / Completed (Figma 1436:15255): plain links, so the tab is in the URL and the page is
 * drawn on the server. The open one is bold with the shop's accent underline and count; on a
 * phone the two share the width.
 */
export default function OrderTabs({ current, counts }: OrderTabsProps) {
  // Render logic
  return (
    <nav aria-label={copy.tabsLabel} className="border-b border-ck-line">
      <ul className="flex gap-2">
        {TABS.map((t) => {
          const on = t.id === current
          return (
            <li key={t.id} className="flex-1 sm:flex-none">
              <Link
                href={t.href}
                aria-current={on ? 'page' : undefined}
                scroll={false}
                className={`relative flex min-h-11 items-center justify-center gap-2 whitespace-nowrap rounded-t-ck px-5 pb-3 pt-2 text-[0.9375rem]! no-underline outline-none touch-manipulation focus-visible:[box-shadow:0_0_0_3px_var(--ck-ring)] ${on ? 'font-semibold! text-ck-ink!' : 'font-medium! text-ck-muted! hover:text-ck-ink!'}`}
              >
                {copy.tabs[t.id]}
                <span
                  className={`rounded-full px-2 text-[0.75rem] font-semibold leading-[1.125rem] tabular-nums ${on ? 'bg-ck-accent text-ck-accent-ink' : 'bg-ck-line text-ck-muted'}`}
                >
                  {counts[t.id]}
                </span>
                {on ? (
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-0 -bottom-px h-0.5 bg-ck-accent"
                  />
                ) : null}
              </Link>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}
