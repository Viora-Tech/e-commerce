'use client'

import { Printer } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { useState } from 'react'
import FormDialog from '@/components/layout/form-dialog'
import SerialListField, { serialsIn } from '@/components/serials/serial-list-field'
import { serialStickersContent } from '@/data/serial-stickers'
import { receiveSerialsContent } from '@/data/serials-flows'
import { useCopy } from '@/hooks/use-copy'

type LineSerialsDialogProps = {
  /** The product the serials are for. */
  name: string
  accepted: number
  /** What was typed for this line before. */
  value: string
  onSave: (value: string) => void
  onClose: () => void
  /** The boxes have no serial of their own: make numbers instead. Left out when none is needed. */
  onMake?: (() => void) | undefined
}

/** The scan box of one received line: one serial per accepted unit, never more. */
export default function LineSerialsDialog({
  name,
  accepted,
  value,
  onSave,
  onClose,
  onMake,
}: LineSerialsDialogProps) {
  // Hooks
  const copy = useCopy(receiveSerialsContent)
  const stickers = useCopy(serialStickersContent)
  // Ready for the next scan: the box starts on a fresh line.
  const [text, setText] = useState(value ? `${value}\n` : '')

  // Event handlers
  const handleSubmit = () => {
    onSave(serialsIn(text).serials.join('\n'))
    onClose()
  }

  // Render logic
  const count = serialsIn(text).serials.length
  const over = count > accepted

  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={copy.dialog.title(name)}
      description={copy.dialog.body(accepted)}
      submitLabel={copy.dialog.save}
      cancelLabel={copy.dialog.cancel}
      submitDisabled={over}
      dirty={text.trim() !== value}
      onSubmit={handleSubmit}
      secondaryAction={
        onMake && count === 0 ? (
          <Button type="button" variant="ghost" onClick={onMake}>
            <Printer data-icon="inline-start" aria-hidden="true" />
            {stickers.open}
          </Button>
        ) : null
      }
    >
      <SerialListField
        id="line-serials"
        label={copy.dialog.list}
        value={text}
        onChange={setText}
        error={over ? copy.tooMany(count, accepted) : null}
        autoFocus
      />
    </FormDialog>
  )
}
