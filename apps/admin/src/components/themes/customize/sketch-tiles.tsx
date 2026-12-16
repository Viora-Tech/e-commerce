'use client'

import { cn } from '@commerce/ui/lib/utils'
import { RadioGroup, RadioGroupItem } from '@commerce/ui/shadcn/radio-group'
import { type ReactNode, useId } from 'react'

type SketchTilesProps<T extends string> = {
  label: string
  value: T
  options: readonly { value: T; label: string; sketch: ReactNode }[]
  onChange: (value: T) => void
}

/**
 * A choice shown as small sketches in a row, the chosen one ringed (Figma "Editor sidebars ·
 * Shopify copy", frames 63 and 68). A radio group underneath, so arrow keys move the choice.
 */
export default function SketchTiles<T extends string>({
  label,
  value,
  options,
  onChange,
}: SketchTilesProps<T>) {
  // Hooks
  const id = useId()

  // Event handlers
  const handleChange = (next: unknown) => {
    const option = options.find((o) => o.value === next)
    if (option) onChange(option.value)
  }

  // Render logic
  return (
    <div className="flex flex-col gap-2">
      <span id={id} className="text-caption leading-[1.1875rem] font-medium text-foreground">
        {label}
      </span>
      <RadioGroup
        value={value}
        onValueChange={handleChange}
        aria-labelledby={id}
        className="grid grid-cols-3 gap-2"
      >
        {options.map((o) => (
          <label
            key={o.value}
            htmlFor={`${id}-${o.value}`}
            className={cn(
              'relative flex cursor-pointer flex-col items-center gap-1.5 rounded-lg border bg-card px-1 pt-2 pb-1.5 text-micro leading-4 text-foreground transition-colors duration-150 has-focus-visible:ring-2 has-focus-visible:ring-ring motion-reduce:transition-none',
              o.value === value
                ? 'border-foreground font-medium ring-1 ring-foreground'
                : 'border-border hover:border-border-strong',
            )}
          >
            <span className="sr-only">
              <RadioGroupItem id={`${id}-${o.value}`} value={o.value} />
            </span>
            <span aria-hidden className="flex h-8 w-full items-center justify-center">
              {o.sketch}
            </span>
            <span className="max-w-full truncate">{o.label}</span>
          </label>
        ))}
      </RadioGroup>
    </div>
  )
}
