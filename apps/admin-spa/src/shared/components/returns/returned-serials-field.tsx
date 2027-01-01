'use client'

import { Checkbox } from '@commerce/ui/shadcn/checkbox'
import { Field, FieldDescription, FieldLabel } from '@commerce/ui/shadcn/field'
import { returnSerialsContent } from '@/data/serials-flows'
import { useCopy } from '@/hooks/use-copy'

type ReturnedSerialsFieldProps = {
  /** The serials sent for the items on this return. */
  serials: string[]
  picked: string[]
  /** How many units the return is for: no more than this can be ticked. */
  quantity: number
  onChange: (picked: string[]) => void
}

/** "Which serial came back?" when more than one could have; leaving it empty is fine. */
export default function ReturnedSerialsField({
  serials,
  picked,
  quantity,
  onChange,
}: ReturnedSerialsFieldProps) {
  // Hooks
  const copy = useCopy(returnSerialsContent)

  // Event handlers
  const handleTick = (serial: string, on: boolean) =>
    onChange(on ? [...picked, serial] : picked.filter((s) => s !== serial))

  // Render logic
  return (
    <fieldset className="flex min-w-0 flex-col gap-2">
      <legend className="mb-2 text-body font-medium">{copy.question}</legend>
      <FieldDescription>{copy.hint}</FieldDescription>
      <div className="flex max-h-48 flex-col gap-2 overflow-y-auto py-2">
        {serials.map((serial, i) => {
          const id = `returned-serial-${i.toString()}`
          return (
            <Field key={serial} orientation="horizontal">
              <Checkbox
                id={id}
                checked={picked.includes(serial)}
                disabled={!picked.includes(serial) && picked.length >= quantity}
                onCheckedChange={(v) => handleTick(serial, Boolean(v))}
              />
              <FieldLabel htmlFor={id} className="font-mono font-normal wrap-anywhere">
                {serial}
              </FieldLabel>
            </Field>
          )
        })}
      </div>
    </fieldset>
  )
}
