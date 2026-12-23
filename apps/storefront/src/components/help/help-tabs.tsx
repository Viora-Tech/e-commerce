import Link from 'next/link'
import type { HelpContent } from '@/data/help'

export type HelpTab = 'faq' | 'contact'

type HelpTabsProps = {
  current: HelpTab
  copy: HelpContent
}

const TABS: { id: HelpTab; href: string }[] = [
  { id: 'faq', href: '/help' },
  { id: 'contact', href: '/help?tab=contact' },
]

/**
 * FAQ / Contact us (Figma 1442:16383, 1442:16474): plain links, so the tab is in the URL
 * (`/help?tab=contact` can be linked from anywhere) and the page is drawn on the server. The open
 * one is bold with the shop's accent underline; the two share the width on a phone.
 */
export default function HelpTabs({ current, copy }: HelpTabsProps) {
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
                className={`relative flex min-h-11 items-center justify-center whitespace-nowrap rounded-t-ck px-5 pb-3 pt-2 text-[0.9375rem]! no-underline outline-none touch-manipulation focus-visible:[box-shadow:0_0_0_3px_var(--ck-ring)] ${on ? 'font-semibold! text-ck-ink!' : 'font-medium! text-ck-muted! hover:text-ck-ink!'}`}
              >
                {copy.tabs[t.id]}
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
