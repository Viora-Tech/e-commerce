'use client'

import { cleanSerial, SERIAL_LENGTH_MAX } from '@commerce/core/serials'
import { Field, FieldLabel } from '@commerce/ui/shadcn/field'
import { Input } from '@commerce/ui/shadcn/input'
import { useState } from 'react'
import { toast } from 'sonner'
import FormDialog from '@/components/layout/form-dialog'
import { serialUnitContent } from '@/data/serials'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'

type CorrectSerialDialogProps = {
  id: string
  serial: string
  onClose: () => void
  onSaved: () => void
}

/** Puts a mistyped serial right; the old one stays in the unit's life. */
export default function CorrectSerialDialog({
  id,
  serial,
  onClose,
  onSaved,
}: CorrectSerialDialogProps) {
  // Hooks
  const { correcting: copy } = useCopy(serialUnitContent)
  const [value, setValue] = useState(serial)

  // Event handlers
  const handleSubmit = async () => {
    try {
      await api.serials.correct({ id, serial: cleanSerial(value) })
    } catch (err) {
      toast.error(errorText(err, copy.failed))
      return
    }
    toast.success(copy.done)
    onClose()
    onSaved()
  }

  // Render logic
  const next = cleanSerial(value)

  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={copy.title}
      description={copy.body}
      submitLabel={copy.save}
      submitDisabled={next === '' || next === serial}
      onSubmit={handleSubmit}
    >
      <Field>
        <FieldLabel htmlFor="correct-serial">{copy.field}</FieldLabel>
        <Input
          id="correct-serial"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          maxLength={SERIAL_LENGTH_MAX}
          autoFocus
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          className="font-mono"
        />
      </Field>
    </FormDialog>
  )
}
