'use client'

import type { MarketShippingCoverage } from '@commerce/core'
import { ChevronRight } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import Link from 'next/link'
import DataCard from '@/components/layout/data-card'
import { marketsContent } from '@/data/markets'
import { useCopy, useLocale } from '@/hooks/use-copy'
import { INTL_LOCALE } from '@/lib/i18n'
import { routes } from '@/lib/routes'

type MarketMoreSettingsCardProps = {
  /** The market's name, for the card's title. */
  name: string
  /** Its countries, for "Shipping to India". */
  countries: string[]
  /** Which of its countries checkout can charge shipping to; null when it could not be read. */
  coverage: MarketShippingCoverage | null
}

type LinkRow = { key: string; label: string; value: string; href: string; warn?: boolean }

/** Countries named before "and N more". */
const SHOWN = 2

/**
 * Shopify's "More settings for India" card in the side column: Shipping (its zones and where it
 * ships), Customer privacy and Policies, each opening its Settings page.
 */
export default function MarketMoreSettingsCard({
  name,
  countries,
  coverage,
}: MarketMoreSettingsCardProps) {
  // Hooks
  const copy = useCopy(marketsContent)
  const locale = useLocale()

  // Helpers
  const listOf = (codes: string[]) => {
    const regions = new Intl.DisplayNames([INTL_LOCALE[locale]], { type: 'region' })
    const names = codes.map((c) => regions.of(c) ?? c)
    const shown = names.slice(0, SHOWN).join(', ')
    return names.length > SHOWN ? copy.moreCountries(shown, names.length - SHOWN) : shown
  }

  // Render logic
  const p = copy.page
  const shippingValue = !coverage
    ? p.shippingUnknown
    : coverage.uncovered.length > 0
      ? p.shippingNone(listOf(coverage.uncovered))
      : p.shippingTo(coverage.zoneNames.join(', '), listOf(countries))
  const rows: LinkRow[] = [
    {
      key: 'shipping',
      label: p.shipping,
      value: shippingValue,
      href: routes.settings.shipping(),
      warn: Boolean(coverage && coverage.uncovered.length > 0),
    },
    { key: 'privacy', label: p.privacy, value: p.privacyValue, href: routes.settings.privacy() },
    {
      key: 'policies',
      label: p.policies,
      value: p.policiesValue,
      href: routes.settings.policies(),
    },
  ]

  return (
    <DataCard title={p.moreSettings(name)} flush>
      <ul className="flex flex-col divide-y divide-border">
        {rows.map((r) => (
          <li key={r.key}>
            <Link
              href={r.href}
              className="flex items-center gap-3 px-4 py-2.5 transition-colors hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:outline-none"
            >
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="text-body font-medium text-ink-strong">{r.label}</span>
                <span
                  className={cn(
                    'truncate text-caption',
                    r.warn ? 'text-warning-foreground dark:text-warning' : 'text-muted-foreground',
                  )}
                >
                  {r.value}
                </span>
              </span>
              <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
            </Link>
          </li>
        ))}
      </ul>
    </DataCard>
  )
}
