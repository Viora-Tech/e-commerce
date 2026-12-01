import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@commerce/ui/shadcn/select'
import type { RenderEditCellProps } from 'react-data-grid'
import { INDIAN_STATES } from '@/data/india'
import { ordersBulkEditContent } from '@/data/orders-bulk-edit'
import { useCopy } from '@/hooks/use-copy'
import { type GridRow, MARKS } from './orders-bulk-model'

/* The select keeps `null` for "nothing chosen", so the empty choice travels under this
   stand-in. */
const NONE = '__none__'

/** State and Mark as cell editor: a popover select that opens at once and commits as soon as one is picked. */
export default function OrdersBulkSelectEditor({
  row,
  column,
  onRowChange,
  onClose,
}: RenderEditCellProps<GridRow>) {
  // Hooks
  const copy = useCopy(ordersBulkEditContent)

  // Render logic
  const isState = column.key === 'stateCode'
  const value = isState ? row.stateCode : row.mark
  return (
    <Select
      defaultOpen
      value={value || NONE}
      onValueChange={(v) =>
        v !== null && onRowChange({ ...row, [column.key]: v === NONE ? '' : v }, true)
      }
      onOpenChange={(open, details) => !open && details.reason !== 'item-press' && onClose(false)}
    >
      <SelectTrigger
        autoFocus
        aria-label={String(column.name)}
        className="size-full rounded-none border-0 bg-card px-2 shadow-none"
      >
        <SelectValue />
      </SelectTrigger>
      {/* Keys stay inside the list: the grid would otherwise treat Enter and Escape as its own. */}
      <SelectContent onKeyDown={(e) => e.stopPropagation()}>
        <SelectItem value={NONE}>{copy.none}</SelectItem>
        {isState
          ? INDIAN_STATES.map((s) => (
              <SelectItem key={s.code} value={s.code}>
                {s.name}
              </SelectItem>
            ))
          : MARKS.map((m) => (
              <SelectItem key={m} value={m}>
                {copy.marks[m]}
              </SelectItem>
            ))}
      </SelectContent>
    </Select>
  )
}
