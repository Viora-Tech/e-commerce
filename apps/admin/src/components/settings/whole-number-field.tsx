'use client'

import { Field, FieldDescription, FieldLabel } from '@commerce/ui/shadcn/field'
import { Input } from '@commerce/ui/shadcn/input'
import { useState } from 'react'

type WholeNumberFieldProps = {
  id: string
  label: string
  value: number
  min: number
  max: number
  onChange: (value: number) => void
  /** The word after the box ("days"). */
  suffix?: string
  hint?: string
  className?: string
}

/** A labelled whole number: the box keeps what is typed, the value stays inside its limits. */
export default function WholeNumberField({
  id,
  label,
  value,
  min,
  max,
  onChange,
  suffix,
  hint,
  className,
}: WholeNumberFieldProps) {
  // Hooks
  const [typed, setTyped] = useState<string | null>(null)

  // Event handlers
  const handleChange = (raw: string) => {
    setTyped(raw)
    const n = Math.round(Number(raw))
    if (raw !== '' && Number.isFinite(n)) onChange(Math.min(max, Math.max(min, n)))
  }

  // Render logic
  return (
    <Field className={className}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <div className="flex items-center gap-2">
        <Input
          size="lg"
          id={id}
          type="number"
          inputMode="numeric"
          min={min}
          max={max}
          value={typed ?? value}
          onChange={(e) => handleChange(e.target.value)}
          onBlur={() => setTyped(null)}
        />
        {suffix ? <span className="text-body text-muted-foreground">{suffix}</span> : null}
      </div>
      {hint ? <FieldDescription>{hint}</FieldDescription> : null}
    </Field>
  )
}
