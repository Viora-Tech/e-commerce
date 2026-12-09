'use client'

import { PURCHASE_LINE_KINDS, type PurchaseLineKind } from '@commerce/core/inventory'
import { Badge } from '@commerce/ui/shadcn/badge'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@commerce/ui/shadcn/select'
import { ToggleGroup, ToggleGroupItem } from '@commerce/ui/shadcn/toggle-group'
import { purchaseOrderFormContent } from '@/data/inventory'
import { useCopy } from '@/hooks/use-copy'
import { isFreePoLine, type PoLine } from './form-state'

type LineKindFieldProps = {
  line: PoLine
  /** The kind can change while the price can (it decides the price). */
  editable: boolean
  onChange: (next: Partial<Pick<PoLine, 'kind' | 'paidOriginal'>>) => void
}

const isKind = (v: unknown): v is PurchaseLineKind =>
  PURCHASE_LINE_KINDS.includes(v as PurchaseLineKind)

/**
 * A purchase order line's type: Normal, Free sample or Replacement, and for a replacement
 * whether its original was paid for. Read-only, a non-normal line shows a small badge.
 */
export default function LineKindField({ line, editable, onChange }: LineKindFieldProps) {
  // Hooks
  const { lines: copy } = useCopy(purchaseOrderFormContent)

  // Helpers
  const hintOf = () =>
    line.kind === 'sample'
      ? copy.sampleHint
      : line.kind === 'replacement'
        ? copy.paidHint[line.paidOriginal ? 'yes' : 'no']
        : null

  // Event handlers
  const handleKind = (value: unknown) => {
    if (isKind(value) && value !== line.kind) onChange({ kind: value })
  }

  const handlePaid = (values: string[]) => {
    const paid = values[0]
    if (paid === 'yes' || paid === 'no') onChange({ paidOriginal: paid === 'yes' })
  }

  // Early returns
  if (!editable) {
    return line.kind === 'normal' ? null : (
      <span className="flex flex-wrap items-center gap-2">
        <Badge variant={isFreePoLine(line) ? 'info' : 'neutral'}>{copy.kinds[line.kind]}</Badge>
        <span className="text-caption text-muted-foreground">{hintOf()}</span>
      </span>
    )
  }

  // Render logic
  const hint = hintOf()

  return (
    <span className="flex flex-col gap-2">
      <span className="flex flex-wrap items-center gap-2">
        <Select items={copy.kinds} value={line.kind} onValueChange={handleKind}>
          <SelectTrigger size="sm" aria-label={copy.kind}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {PURCHASE_LINE_KINDS.map((k) => (
              <SelectItem key={k} value={k}>
                {copy.kinds[k]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {line.kind === 'replacement' ? (
          <span className="flex flex-wrap items-center gap-2 text-caption">
            <span>{copy.paidQuestion}</span>
            <ToggleGroup
              variant="segmented"
              size="sm"
              aria-label={copy.paidQuestion}
              value={[line.paidOriginal ? 'yes' : 'no']}
              onValueChange={handlePaid}
            >
              <ToggleGroupItem value="yes" className="px-3">
                {copy.paidYes}
              </ToggleGroupItem>
              <ToggleGroupItem value="no" className="px-3">
                {copy.paidNo}
              </ToggleGroupItem>
            </ToggleGroup>
          </span>
        ) : null}
      </span>
      {hint ? <span className="text-caption text-muted-foreground">{hint}</span> : null}
    </span>
  )
}
