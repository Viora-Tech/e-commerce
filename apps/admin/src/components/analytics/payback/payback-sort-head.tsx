import { ArrowDown, ArrowUp, ArrowUpDown } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import type { PaybackSort, PaybackSortKey } from './payback-rows'

type PaybackSortHeadProps = {
  label: string
  column: PaybackSortKey
  sort: PaybackSort
  onSort: (column: PaybackSortKey) => void
  /** Read out: "Sort by Put in". */
  srLabel: string
  end?: boolean
}

/** A header that sorts the table by its column; the arrow shows the direction. */
export default function PaybackSortHead({
  label,
  column,
  sort,
  onSort,
  srLabel,
  end,
}: PaybackSortHeadProps) {
  // Render logic
  const active = sort.key === column
  const Icon = !active ? ArrowUpDown : sort.desc ? ArrowDown : ArrowUp
  return (
    <button
      type="button"
      onClick={() => onSort(column)}
      aria-label={srLabel}
      className={cn(
        'inline-flex items-center gap-1 rounded-sm hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        end && 'flex-row-reverse',
        active && 'text-foreground',
      )}
    >
      {label}
      <Icon aria-hidden="true" className={cn('size-3', !active && 'opacity-50')} />
    </button>
  )
}
