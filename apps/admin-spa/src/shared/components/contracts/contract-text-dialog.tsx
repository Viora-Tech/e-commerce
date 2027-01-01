'use client'

import { CONTRACT_BLANKS, CONTRACT_TEXT_MAX } from '@commerce/core/contracts'
import { Field, FieldDescription, FieldLabel } from '@commerce/ui/shadcn/field'
import { Textarea } from '@commerce/ui/shadcn/textarea'
import { useState } from 'react'
import FormDialog from '@/components/layout/form-dialog'
import { contractFormContent } from '@/data/contracts'
import { useCopy } from '@/hooks/use-copy'

type ContractTextDialogProps = {
  body: string
  onSave: (body: string) => void
  onClose: () => void
}

/** "Edit text": the contract as plain text, with the blanks that fill in by themselves. */
export default function ContractTextDialog({ body, onSave, onClose }: ContractTextDialogProps) {
  // Hooks
  const { text: copy } = useCopy(contractFormContent)
  const [draft, setDraft] = useState(body)

  // Render logic
  return (
    <FormDialog
      open
      size="wide"
      onOpenChange={(open) => !open && onClose()}
      title={copy.dialogTitle}
      description={copy.dialogBody}
      submitLabel={copy.done}
      cancelLabel={copy.cancel}
      dirty={draft !== body}
      onSubmit={() => onSave(draft)}
    >
      <Field>
        <FieldLabel htmlFor="contract-body">{copy.field}</FieldLabel>
        <Textarea
          id="contract-body"
          value={draft}
          rows={16}
          maxLength={CONTRACT_TEXT_MAX}
          onChange={(e) => setDraft(e.target.value)}
        />
        <FieldDescription>
          {copy.blanks} {CONTRACT_BLANKS.map((b) => `{${b}} ${copy.blankNames[b]}`).join(', ')}
        </FieldDescription>
      </Field>
    </FormDialog>
  )
}
