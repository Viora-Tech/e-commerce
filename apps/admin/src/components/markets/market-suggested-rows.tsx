'use client'

import { CirclePlus, Sparkle, X } from '@commerce/ui/icons'
import { useEffect, useState } from 'react'
import Link from '@/components/layout/link'
import { marketsContent } from '@/data/markets'
import { useCopy, useLocale } from '@/hooks/use-copy'
import { INTL_LOCALE } from '@/lib/i18n'
import { routes } from '@/lib/routes'

type MarketSuggestedRowsProps = {
  /** Countries shoppers came from that no market sells to, busiest first (ISO codes). */
  countries: string[]
  /** Columns the table spans. */
  colSpan: number
}

/** Where a viewer's dismissed suggestions are kept (a per-viewer convenience). */
const DISMISSED_KEY = 'markets.suggestions.dismissed'

function readDismissed(): string[] {
  try {
    const raw = window.localStorage.getItem(DISMISSED_KEY)
    const list: unknown = raw ? JSON.parse(raw) : []
    return Array.isArray(list) ? list.filter((c): c is string => typeof c === 'string') : []
  } catch {
    return []
  }
}

function saveDismissed(list: string[]): void {
  try {
    window.localStorage.setItem(DISMISSED_KEY, JSON.stringify(list))
  } catch {
    // Private windows and blocked storage: the row just comes back next visit.
  }
}

/**
 * Shopify's suggested-market rows under the markets: "✦ Create United States Market ⊕", from
 * the countries shoppers' carts came from, each dismissed with ✕. Opens New market with the
 * country and its name filled in.
 */
export default function MarketSuggestedRows({ countries, colSpan }: MarketSuggestedRowsProps) {
  // Hooks
  const copy = useCopy(marketsContent)
  const locale = useLocale()
  const [dismissed, setDismissed] = useState<string[] | null>(null)
  useEffect(() => setDismissed(readDismissed()), [])

  // Event handlers
  const handleDismiss = (code: string) => {
    const next = [...(dismissed ?? []), code]
    setDismissed(next)
    saveDismissed(next)
  }

  // Early returns
  if (dismissed === null) return null

  // Render logic
  const names = new Intl.DisplayNames([INTL_LOCALE[locale]], { type: 'region' })
  const shown = countries.filter((c) => !dismissed.includes(c))

  return (
    <>
      {shown.map((code) => {
        const name = names.of(code) ?? code
        return (
          <tr key={code} className="group border-t bg-muted/40 hover:bg-violet-soft">
            <td colSpan={colSpan} className="px-3 py-2.5">
              <div className="flex items-center gap-2">
                <Link
                  href={routes.markets.newFor(code, name)}
                  className="flex min-w-0 items-center gap-2 text-body text-violet"
                >
                  <Sparkle aria-hidden="true" className="size-4 shrink-0" />
                  <span className="truncate">{copy.list.suggest(name)}</span>
                  <CirclePlus aria-hidden="true" className="size-4 shrink-0 opacity-70" />
                </Link>
                <button
                  type="button"
                  onClick={() => handleDismiss(code)}
                  aria-label={`${copy.list.dismiss}: ${copy.list.suggest(name)}`}
                  className="ms-auto grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-secondary hover:text-foreground"
                >
                  <X aria-hidden="true" className="size-4" />
                </button>
              </div>
            </td>
          </tr>
        )
      })}
    </>
  )
}
