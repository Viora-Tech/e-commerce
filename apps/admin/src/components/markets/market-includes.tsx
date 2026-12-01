'use client'

import { ChevronDown, Globe } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import { Popover, PopoverContent, PopoverTrigger } from '@commerce/ui/shadcn/popover'
import { marketsContent } from '@/data/markets'
import { useCopy, useLocale } from '@/hooks/use-copy'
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
 * Shopify's Includes column and market page show them. Past `max`, the list shows Shopify's
 * "🌐 27 regions"; the market page's chips end in "+24 more ⌄", which opens the full list.
 */
export default function MarketIncludes({
  countries,
  max = 3,
  variant = 'plain',
}: MarketIncludesProps) {
  // Hooks
  const locale = useLocale()
  const copy = useCopy(marketsContent)

  // Render logic
  const regions = new Intl.DisplayNames([INTL_LOCALE[locale]], { type: 'region' })
  const shown = countries.slice(0, max)
  const more = countries.length - shown.length
  const chip = variant === 'chip'

  // Early returns
  if (!chip && more > 0) {
    return (
      <span className="inline-flex items-center gap-1.5 text-body text-ink-strong">
        <Globe aria-hidden="true" className="size-4 text-muted-foreground" />
        {copy.list.regions(countries.length)}
      </span>
    )
  }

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
      {more > 0 ? (
        <Popover>
          <PopoverTrigger
            render={
              <button
                type="button"
                className="inline-flex h-7 items-center gap-1 rounded-md px-1.5 text-body text-ink-strong hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
            }
          >
            {copy.list.more(more)}
            <ChevronDown aria-hidden="true" className="size-3.5" />
          </PopoverTrigger>
          <PopoverContent align="start" className="max-h-72 w-60 overflow-y-auto p-1">
            <ul className="flex flex-col">
              {countries.map((code) => (
                <li key={code} className="flex items-center gap-2 px-2 py-1.5 text-body">
                  <CountryFlag code={code} />
                  <span className="truncate">{regions.of(code) ?? code}</span>
                </li>
              ))}
            </ul>
          </PopoverContent>
        </Popover>
      ) : null}
    </span>
  )
}
