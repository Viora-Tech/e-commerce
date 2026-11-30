'use client'

import { cn } from '@commerce/ui/lib/utils'
import { useLocale } from '@/hooks/use-copy'
import { INTL_LOCALE } from '@/lib/i18n'
import CountryFlag from './country-flag'

type MarketIncludesProps = {
  /** Country codes, in the market's order. */
  countries: string[]
  /** Countries shown before "+N". */
  max?: number
  /** `plain`: flag and name in a line (the list's Includes column); `chip`: grey chips (market page). */
  variant?: 'plain' | 'chip'
}

/**
 * The countries a market includes, each with its flag and name in the admin's language, as
 * Shopify's Includes column and market page show them; past `max`, a "+N".
 */
export default function MarketIncludes({
  countries,
  max = 3,
  variant = 'plain',
}: MarketIncludesProps) {
  // Hooks
  const locale = useLocale()

  // Render logic
  const regions = new Intl.DisplayNames([INTL_LOCALE[locale]], { type: 'region' })
  const shown = countries.slice(0, max)
  const more = countries.length - shown.length
  const chip = variant === 'chip'

  return (
    <span
      className={cn('flex min-w-0 flex-wrap items-center', chip ? 'gap-1.5' : 'gap-x-3 gap-y-1')}
    >
      {shown.map((code) => (
        <span
          key={code}
          className={cn(
            'inline-flex min-w-0 items-center gap-1.5 text-body text-ink-strong',
            chip && 'h-7 rounded-md bg-secondary px-2',
          )}
        >
          <CountryFlag code={code} />
          <span className="truncate">{regions.of(code) ?? code}</span>
        </span>
      ))}
      {more > 0 ? <span className="text-caption text-muted-foreground">+{more}</span> : null}
    </span>
  )
}
