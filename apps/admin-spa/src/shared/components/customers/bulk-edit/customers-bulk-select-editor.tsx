import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@commerce/ui/shadcn/select'
import type { RenderEditCellProps } from 'react-data-grid'
import { customersBulkEditContent } from '@/data/customers-bulk-edit'
import { useCopy } from '@/hooks/use-copy'
import type { GridRow } from './customers-bulk-model'

/** Marketing consent cell editor: a popover select that opens at once and commits as soon as one is picked. */
export default function CustomersBulkSelectEditor({
  row,
  column,
  onRowChange,
  onClose,
}: RenderEditCellProps<GridRow>) {
  // Hooks
  const copy = useCopy(customersBulkEditContent)

  // Render logic
  return (
    <Select
      defaultOpen
      value={String((row as Record<string, unknown>)[column.key] ?? 'no')}
      onValueChange={(v) => v !== null && onRowChange({ ...row, [column.key]: v }, true)}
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
        <SelectItem value="yes">{copy.consent.yes}</SelectItem>
        <SelectItem value="no">{copy.consent.no}</SelectItem>
      </SelectContent>
    </Select>
  )
}
