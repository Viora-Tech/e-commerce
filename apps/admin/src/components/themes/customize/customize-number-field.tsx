'use client'

import { cn } from '@commerce/ui/lib/utils'
import { Input } from '@commerce/ui/shadcn/input'
import { Slider } from '@commerce/ui/shadcn/slider'
import { FIELD_CONTROL } from '@/lib/customize-field-styles'
import FieldFrame from './field-frame'
import SliderField from './slider-field'

type CustomizeNumberFieldProps = {
  field: {
    label?: string
    placeholder?: string
    min?: number
    max?: number
    step?: number
    /** The unit inside the number box ("s"), for a field with both a min and a max. */
    unit?: string
    /** A Blocks theme setting: Shopify's compact row. */
    section?: string
  }
  value: number | undefined
  onChange: (value: number) => void
  id?: string
  readOnly?: boolean
  name: string
}

/**
 * Puck's `number` field on Shopify's compact row: the label on the left, then a slider beside a
 * small number box when the field has both a min and a max.
 */
export default function CustomizeNumberField({
  field,
  value,
  onChange,
  id,
  readOnly,
  name,
}: CustomizeNumberFieldProps) {
  // Event handlers
  const handleChange = (raw: string) => {
    const next = Number(raw)
    if (!Number.isNaN(next)) onChange(next)
  }

  // Early returns
  if (field.unit && field.min !== undefined && field.max !== undefined && !readOnly) {
    return (
      <SliderField
        label={field.label ?? name}
        value={value ?? field.min}
        min={field.min}
        max={field.max}
        step={field.step ?? 1}
        unit={field.unit}
        onChange={onChange}
      />
    )
  }

  // Render logic
  const label = field.label ?? name
  const hasRange = field.min !== undefined && field.max !== undefined
  const current = value ?? field.min ?? 0

  return (
    <FieldFrame label={label} htmlFor={id} compact>
      <div className="flex items-center gap-3">
        {hasRange ? (
          <Slider
            value={current}
            min={field.min}
            max={field.max}
            step={field.step ?? 1}
            disabled={readOnly}
            onValueChange={(next) => {
              const n = typeof next === 'number' ? next : next[0]
              if (typeof n === 'number') onChange(n)
            }}
            aria-label={label}
            className="min-w-0 flex-1"
          />
        ) : null}
        <Input
          id={id}
          type="number"
          value={value ?? ''}
          min={field.min}
          max={field.max}
          step={field.step}
          placeholder={field.placeholder}
          disabled={readOnly}
          onChange={(e) => handleChange(e.target.value)}
          size="lg"
          className={cn(FIELD_CONTROL, hasRange && 'w-16 shrink-0 px-1.5 text-center tabular-nums')}
        />
      </div>
    </FieldFrame>
  )
}
