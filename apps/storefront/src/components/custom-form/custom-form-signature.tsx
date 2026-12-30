'use client'

import type { Signature } from '@commerce/core/contracts'
import { type CustomFormField as Field, signerNameKey } from '@commerce/plugin-forms/types'
import { cn } from '@commerce/ui/lib/utils'
import SignaturePad from '@/components/contract/signature-pad'
import { customFormContent } from '@/data/custom-form'
import { CK_INPUT, CK_INPUT_HEIGHT, CK_LABEL } from '@/lib/checkout-classes'

type CustomFormSignatureProps = {
  field: Field
  strokes: Signature
  name: string
  /** The words of the error on the drawing, or null. */
  drawError: string | null
  /** The words of the error on the typed name, or null. */
  nameError: string | null
  onStrokes: (update: (strokes: Signature) => Signature) => void
  onName: (name: string) => void
}

/**
 * A signature field: the box to draw in (the contracts pad, same size and rules) and the signer's
 * full name under it. Both go into the post: the points as JSON under the field's key, the name
 * under `<key>.name`.
 */
export default function CustomFormSignature({
  field,
  strokes,
  name,
  drawError,
  nameError,
  onStrokes,
  onName,
}: CustomFormSignatureProps) {
  // Render logic
  const copy = customFormContent.signature
  const id = `cf-${field.key}`
  const nameNote = nameError ? `${id}-name-error` : undefined

  return (
    <div className="flex flex-col gap-3">
      <input type="hidden" name={field.key} value={strokes.length ? JSON.stringify(strokes) : ''} />
      <SignaturePad
        value={strokes}
        onChange={onStrokes}
        label={field.required ? `${field.label} *` : field.label}
        help={field.help ?? copy.help}
        clearLabel={copy.clear}
        error={drawError}
        noteId={`${id}-note`}
      />
      <div className="flex flex-col gap-1.5">
        <label htmlFor={id} className={CK_LABEL}>
          {copy.name}
        </label>
        <input
          id={id}
          name={signerNameKey(field.key)}
          type="text"
          autoComplete="name"
          maxLength={120}
          placeholder={field.placeholder}
          value={name}
          aria-invalid={nameError ? true : undefined}
          aria-describedby={nameNote}
          onChange={(e) => onName(e.target.value)}
          className={cn(CK_INPUT, CK_INPUT_HEIGHT)}
        />
        {nameError ? (
          <p id={nameNote} className="text-[0.8125rem] text-ck-danger">
            {nameError}
          </p>
        ) : null}
      </div>
    </div>
  )
}
