'use client'

import MarketsAreaSkeleton from '@/components/markets/markets-area-skeleton'
import { marketsContent } from '@/data/markets'
import { useCopy } from '@/hooks/use-copy'

/* The list's own skeleton: its title, the List | Graph switch and the markets table. */
export default function Loading() {
  // Hooks
  const copy = useCopy(marketsContent)

  // Render logic
  return (
    <MarketsAreaSkeleton
      title={copy.title}
      heading={copy.listTitle}
      actions
      columns={[
        { label: copy.columns.market },
        { label: copy.columns.status },
        { label: copy.columns.includes, className: 'hidden sm:table-cell' },
        { label: copy.columns.customizations, className: 'hidden md:table-cell' },
      ]}
    />
  )
}
