'use client'

import type { MarketView } from '@commerce/core'
import { ChevronsUpDown } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import { useRouter } from 'next/navigation'
import type { ReactNode } from 'react'
import StatusChip from '@/components/layout/status-chip'
import { marketsContent } from '@/data/markets'
import { useCopy } from '@/hooks/use-copy'
import { routes } from '@/lib/routes'
import MarketIncludes from './market-includes'
import MarketNameCell from './market-name-cell'
import MarketSuggestedRows from './market-suggested-rows'

type MarketsTableProps = {
  markets: MarketView[]
  /** What each market changes from the store, already joined ("AED · /ae"). */
  customizations: (m: MarketView) => string
  /** Countries without shipping, by market id. */
  unshipped: Record<string, number>
  /** Countries shoppers came from that no market sells to yet. */
  suggested: string[]
  /** Flips the name sort (the ⇅ beside "Market"). */
  onSortName: () => void
  /** A row's kebab, shown on hover; none for members who cannot manage markets. */
  rowActions?: ((m: MarketView) => ReactNode) | undefined
  /** Shown instead of rows when a search or filter matches nothing. */
  empty: ReactNode
}

const COLUMNS = 4
const HEAD = 'h-10 px-3 text-left text-caption font-medium text-muted-foreground'
const CELL = 'h-11 px-3 align-middle'

/**
 * Shopify's markets table: a grey header (Market ⇅, Status, Includes, Customizations), one plain
 * row per market (a click opens it), a solid Active or grey Draft badge, the kebab on hover, and
 * the suggested-market rows at the bottom.
 */
export default function MarketsTable({
  markets,
  customizations,
  unshipped,
  suggested,
  onSortName,
  rowActions,
  empty,
}: MarketsTableProps) {
  // Hooks
  const copy = useCopy(marketsContent)
  const router = useRouter()

  return (
    <table className="w-full table-fixed border-collapse text-body">
      <thead className="bg-muted/60">
        <tr>
          <th className={cn(HEAD, 'w-[24%]')}>
            <button
              type="button"
              onClick={onSortName}
              className="inline-flex items-center gap-1 hover:text-foreground"
            >
              {copy.columns.market}
              <ChevronsUpDown aria-hidden="true" className="size-3.5" />
            </button>
          </th>
          <th className={cn(HEAD, 'w-[13%]')}>{copy.columns.status}</th>
          <th className={cn(HEAD, 'w-[32%]')}>{copy.columns.includes}</th>
          <th className={HEAD}>{copy.columns.customizations}</th>
        </tr>
      </thead>
      <tbody>
        {markets.length === 0 ? (
          <tr className="border-t">
            <td colSpan={COLUMNS}>{empty}</td>
          </tr>
        ) : null}
        {markets.map((m) => (
          <tr
            key={m.id}
            onClick={() => router.push(routes.markets.detail(m.id))}
            className="group cursor-pointer border-t hover:bg-muted/50"
          >
            <td className={CELL}>
              <MarketNameCell market={m} unshipped={unshipped[m.id] ?? 0} />
            </td>
            <td className={CELL}>
              <StatusChip tone={m.enabled ? 'success' : 'neutral'} dot={false}>
                {m.enabled ? copy.list.active : copy.list.draft}
              </StatusChip>
            </td>
            <td className={CELL}>
              <MarketIncludes countries={m.countries} />
            </td>
            <td className={CELL}>
              <div className="flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate text-muted-foreground">
                  {customizations(m)}
                </span>
                {rowActions ? (
                  // biome-ignore lint/a11y/noStaticElementInteractions: stops the row's click under the menu
                  // biome-ignore lint/a11y/useKeyWithClickEvents: the menu button handles keys
                  <span
                    onClick={(e) => e.stopPropagation()}
                    className="opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100"
                  >
                    {rowActions(m)}
                  </span>
                ) : null}
              </div>
            </td>
          </tr>
        ))}
        <MarketSuggestedRows countries={suggested} colSpan={COLUMNS} />
      </tbody>
    </table>
  )
}
