'use client'

import { cn } from '@commerce/ui/lib/utils'
import Link from '@/components/layout/link'
import SettingsTableCell from '@/components/settings/settings-table-cell'
import SettingsTableRow from '@/components/settings/settings-table-row'
import RowMenu from '@/components/table/row-menu'
import { analyticsDashboardContent } from '@/data/analytics-dashboard'
import { useCopy, useFormat } from '@/hooks/use-copy'

export type ReportListItem = {
  key: string
  name: string
  category: string
  href: string
  /** ISO time this browser last opened it. */
  viewed: string | null
  creator: string
  /** A saved report: the row's ⋯ menu renames or deletes it. */
  saved?: { onRename: () => void; onDelete: () => void } | undefined
}

type ReportsListRowProps = { item: ReportListItem }

const TIME = { hour: 'numeric', minute: '2-digit' } as const

function sameDay(a: Date, b: Date): boolean {
  return a.toDateString() === b.toDateString()
}

/**
 * One row of Shopify's Reports table: the name (a link), its category, when it was last opened
 * here ("Today at 2:14 pm"), who made it, and, on a saved report, a ⋯ menu shown on hover.
 */
export default function ReportsListRow({ item }: ReportsListRowProps) {
  // Hooks
  const copy = useCopy(analyticsDashboardContent.reportsList)
  const fmt = useFormat()

  // Render logic
  const viewed = item.viewed ? new Date(item.viewed) : null
  const viewedText = !viewed
    ? ''
    : sameDay(viewed, new Date())
      ? fmt.pattern(viewed, TIME).toLowerCase()
      : fmt.day(viewed)

  return (
    <SettingsTableRow href={item.href} className="group">
      <SettingsTableCell className="h-9 px-3">
        <Link
          href={item.href}
          className="truncate text-ink-strong hover:underline focus-visible:underline focus-visible:outline-none"
        >
          {item.name}
        </Link>
      </SettingsTableCell>
      <SettingsTableCell className="hidden h-9 px-3 text-foreground sm:table-cell">
        {item.category}
      </SettingsTableCell>
      <SettingsTableCell className="hidden h-9 px-3 text-foreground tabular-nums md:table-cell">
        {viewedText}
      </SettingsTableCell>
      <SettingsTableCell className="hidden h-9 px-3 text-foreground lg:table-cell">
        {item.creator}
      </SettingsTableCell>
      <SettingsTableCell className="h-9 w-12 px-2 text-right">
        {item.saved ? (
          <div
            className={cn(
              'opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100',
              'has-[[data-popup-open]]:opacity-100',
            )}
          >
            <RowMenu
              items={[
                { label: copy.rename, onSelect: item.saved.onRename },
                { label: copy.remove, onSelect: item.saved.onDelete, destructive: true },
              ]}
            />
          </div>
        ) : null}
      </SettingsTableCell>
    </SettingsTableRow>
  )
}
