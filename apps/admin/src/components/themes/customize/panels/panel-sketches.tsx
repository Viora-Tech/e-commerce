'use client'

import { cn } from '@commerce/ui/lib/utils'
import { RadioGroup, RadioGroupItem } from '@commerce/ui/shadcn/radio-group'
import { type ReactNode, useId } from 'react'
import FieldFrame from '../field-frame'

type PanelSketchesProps = {
  label: string
  value: string
  options: readonly { value: string; label: string; sketch: ReactNode }[]
  onChange: (value: string) => void
}

/** A choice as small drawings beside its name (frames 95 and 101), the chosen one ringed. */
export default function PanelSketches({ label, value, options, onChange }: PanelSketchesProps) {
  // Hooks
  const id = useId()

  return (
    <FieldFrame label={label} compact>
      <RadioGroup
        value={value}
        onValueChange={(next) => onChange(String(next))}
        aria-label={label}
        className="grid grid-cols-3 gap-1.5"
      >
        {options.map((o) => (
          <label
            key={o.value}
            htmlFor={`${id}-${o.value}`}
            title={o.label}
            className={cn(
              'relative flex h-8 cursor-pointer items-center justify-center rounded-lg border bg-card transition-colors duration-150 has-focus-visible:ring-2 has-focus-visible:ring-ring motion-reduce:transition-none',
              o.value === value
                ? 'border-foreground ring-1 ring-foreground'
                : 'border-border hover:border-border-strong',
            )}
          >
            <span className="sr-only">
              <RadioGroupItem id={`${id}-${o.value}`} value={o.value} aria-label={o.label} />
            </span>
            <span aria-hidden className="flex items-center gap-0.5">
              {o.sketch}
            </span>
          </label>
        ))}
      </RadioGroup>
    </FieldFrame>
  )
}
