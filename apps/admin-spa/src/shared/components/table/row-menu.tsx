'use client'

import ActionMenu, { type ActionItem } from '@/components/layout/action-menu'
import { tableContent } from '@/data/table'
import { useCopy } from '@/hooks/use-copy'

type RowMenuProps = {
  items: readonly ActionItem[]
  /** Told when the menu opens or closes. */
  onOpenChange?: ((open: boolean) => void) | undefined
  contentClassName?: string | undefined
  /** ActionMenu's smaller one-line items (on by default for every menu). */
  compact?: boolean
  /** ActionMenu's search box ("Search actions") and its no-match line. */
  searchLabel?: string | undefined
  noMatchesLabel?: string | undefined
}

/** The ⋯ menu at the end of a table row: ActionMenu with the table's "More" label. */
export default function RowMenu({
  items,
  onOpenChange,
  contentClassName,
  compact = true,
  searchLabel,
  noMatchesLabel,
}: RowMenuProps) {
  // Hooks
  const copy = useCopy(tableContent)

  // Render logic
  return (
    <ActionMenu
      label={copy.more}
      items={items}
      onOpenChange={onOpenChange}
      contentClassName={contentClassName}
      compact={compact}
      searchLabel={searchLabel}
      noMatchesLabel={noMatchesLabel}
    />
  )
}
