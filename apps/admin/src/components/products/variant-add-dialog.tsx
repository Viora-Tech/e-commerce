'use client'

import { Field, FieldError, FieldLabel } from '@commerce/ui/shadcn/field'
import { useState } from 'react'
import SuggestInput from '@/components/fields/suggest-input'
import FormDialog from '@/components/layout/form-dialog'
import { productFormContent } from '@/data/product-form'
import { useCopy } from '@/hooks/use-copy'
import type { OptionRow, VariantRow } from './form-state'
import { planAddVariant } from './option-values'

type VariantAddDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The options that build the matrix, in order. */
  options: OptionRow[]
  variants: VariantRow[]
  /** One value per option; the card adds new values and brings back a deleted combination. */
  onAdd: (picked: string[]) => void
}

/** "Add variant": one value per option, picked from the option's values or typed new. */
export default function VariantAddDialog({
  open,
  onOpenChange,
  options,
  variants,
  onAdd,
}: VariantAddDialogProps) {
  // Hooks
  const { variants: copy } = useCopy(productFormContent)
  const [picked, setPicked] = useState<string[]>([])

  // Event handlers
  const handlePick = (index: number, value: string) =>
    setPicked((now) => options.map((_, i) => (i === index ? value : (now[i] ?? ''))))

  const handleOpenChange = (next: boolean) => {
    if (!next) setPicked([])
    onOpenChange(next)
  }

  const handleSubmit = () => {
    onAdd(options.map((_, i) => picked[i] ?? ''))
    setPicked([])
  }

  // Render logic
  const complete = options.every((_, i) => (picked[i] ?? '').trim() !== '')
  const exists = complete && planAddVariant(options, variants, picked).exists

  return (
    <FormDialog
      open={open}
      onOpenChange={handleOpenChange}
      title={copy.addVariantDialog.title}
      description={copy.addVariantDialog.body}
      submitLabel={copy.addVariantDialog.submit}
      submitDisabled={!complete || exists}
      dirty={picked.some((v) => v.trim())}
      onSubmit={handleSubmit}
    >
      <div className="flex flex-col gap-4">
        {options.map((option, i) => (
          <Field key={option.id ?? option.name}>
            <FieldLabel htmlFor={`add-variant-${i}`}>{option.name}</FieldLabel>
            <SuggestInput
              id={`add-variant-${i}`}
              value={picked[i] ?? ''}
              suggestions={option.values}
              onChange={(value) => handlePick(i, value)}
            />
          </Field>
        ))}
        {exists ? <FieldError>{copy.addVariantDialog.exists}</FieldError> : null}
      </div>
    </FormDialog>
  )
}
