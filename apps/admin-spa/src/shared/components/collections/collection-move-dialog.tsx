'use client'

import { Field, FieldDescription, FieldError, FieldLabel } from '@commerce/ui/shadcn/field'
import { Input } from '@commerce/ui/shadcn/input'
import { useState } from 'react'
import FormDialog from '@/components/layout/form-dialog'
import { collectionDetailContent } from '@/data/collections'
import { useCopy } from '@/hooks/use-copy'

type CollectionMoveDialogProps = {
  title: string
  /** Where it sits now (1 is first). */
  current: number
  total: number
  onClose: () => void
  onMove: (position: number) => void
}

/** "Move to position": lets a product cross pages, which dragging cannot (audit #67). */
export default function CollectionMoveDialog({
  title,
  current,
  total,
  onClose,
  onMove,
}: CollectionMoveDialogProps) {
  // Hooks
  const { products: copy } = useCopy(collectionDetailContent)
  const [value, setValue] = useState(String(current))
  const [tried, setTried] = useState(false)

  // Helpers
  const isValid = (n: number) => Number.isInteger(n) && n >= 1 && n <= total

  // Event handlers
  const handleSubmit = () => {
    setTried(true)
    if (isValid(Number(value))) onMove(Number(value))
  }

  // Render logic
  const invalid = tried && !isValid(Number(value))

  return (
    <FormDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      title={copy.move.title(title)}
      submitLabel={copy.move.submit}
      onSubmit={handleSubmit}
    >
      <Field data-invalid={invalid ? true : undefined}>
        <FieldLabel htmlFor="collection-move-to">{copy.move.label}</FieldLabel>
        <Input
          id="collection-move-to"
          type="number"
          inputMode="numeric"
          min={1}
          max={total}
          value={value}
          aria-invalid={invalid ? true : undefined}
          onChange={(e) => setValue(e.target.value)}
          className="w-28"
        />
        {invalid ? (
          <FieldError>{copy.move.invalid(total)}</FieldError>
        ) : (
          <FieldDescription>{copy.move.help(total)}</FieldDescription>
        )}
      </Field>
    </FormDialog>
  )
}
