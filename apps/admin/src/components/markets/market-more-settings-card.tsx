'use client'

import { ChevronRight } from '@commerce/ui/icons'
import Link from '@/components/layout/link'
import { marketsContent } from '@/data/markets'
import { useCopy } from '@/hooks/use-copy'
import { routes } from '@/lib/routes'
import MarketsSection from './markets-section'

type MarketMoreSettingsCardProps = {
  /** The market's name, for the section's label. */
  name: string
}

type LinkRow = { key: string; label: string; value: string; href: string }

/**
 * Shopify's "More settings for India" in the side column: a small label over a box of Customer
 * privacy and Policies, each opening its Settings page. Shipping is a row of the main column, as
 * on Shopify.
 */
export default function MarketMoreSettingsCard({ name }: MarketMoreSettingsCardProps) {
  // Hooks
  const copy = useCopy(marketsContent)

  // Render logic
  const p = copy.page
  const rows: LinkRow[] = [
    { key: 'privacy', label: p.privacy, value: p.privacyValue, href: routes.settings.privacy() },
    {
      key: 'policies',
      label: p.policies,
      value: p.policiesValue,
      href: routes.settings.policies(),
    },
  ]

  return (
    <MarketsSection title={p.moreSettings(name)} size="side">
      <ul className="flex flex-col divide-y divide-border">
        {rows.map((r) => (
          <li key={r.key}>
            <Link
              href={r.href}
              className="flex items-center gap-3 px-3 py-2 transition-colors hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:outline-none"
            >
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="text-body font-medium text-ink-strong">{r.label}</span>
                <span className="truncate text-caption text-muted-foreground">{r.value}</span>
              </span>
              <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
            </Link>
          </li>
        ))}
      </ul>
    </MarketsSection>
  )
}
