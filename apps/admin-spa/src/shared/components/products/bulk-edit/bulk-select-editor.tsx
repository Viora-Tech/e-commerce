import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@commerce/ui/shadcn/select'
import type { RenderEditCellProps } from 'react-data-grid'
import { bulkEditContent } from '@/data/bulk-edit'
import { useCopy } from '@/hooks/use-copy'
import { cellValue, type GridRow, STATUSES, withCell } from './bulk-edit-model'

/** Select cell editor (status, Yes/No): a popover select that opens at once and commits as soon as one is picked. */
export default function BulkSelectEditor<R extends GridRow>({
  row,
  column,
  onRowChange,
  onClose,
}: RenderEditCellProps<R>) {
  // Hooks
  const copy = useCopy(bulkEditContent)

  // Render logic
  const isStatus = column.key === 'status'
  const options = isStatus
    ? STATUSES.map((s) => ({ value: s, label: copy.statuses[s] }))
    : (['yes', 'no'] as const).map((v) => ({ value: v, label: copy.yesNo[v] }))
  const label = (copy.columns as Record<string, unknown>)[column.key]

  return (
    <Select
      defaultOpen
      value={cellValue(row, column.key)}
      onValueChange={(v) => v !== null && onRowChange(withCell(row, column.key, v), true)}
      onOpenChange={(open, details) => !open && details.reason !== 'item-press' && onClose(false)}
    >
      <SelectTrigger
        autoFocus
        aria-label={typeof label === 'string' ? label : column.key}
        className="size-full rounded-none border-0 bg-card px-2 shadow-none"
      >
        <SelectValue />
      </SelectTrigger>
      {/* Keys stay inside the list: the grid would otherwise treat Enter and Escape as its own. */}
      <SelectContent onKeyDown={(e) => e.stopPropagation()}>
        {options.map((o) => (
          <SelectItem key={o.value} value={o.value}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
