'use client'

import { Minus, Plus } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { Input } from '@commerce/ui/shadcn/input'
import { quantityInputContent } from '@/data/common'
import { useCopy } from '@/hooks/use-copy'
import { toCount } from './form-state'

type UnitStepperProps = {
  id: string
  /** Over the box: "Accept", "Reject". */
  label: string
  /** The line's name, read out after the label. */
  of: string
  value: string
  onChange: (value: string) => void
  /** Units that can still be counted here; + stops there. */
  max: number
}

/** A small − 18 + box with its label above (Receive items). */
export default function UnitStepper({ id, label, of, value, onChange, max }: UnitStepperProps) {
  // Hooks
  const copy = useCopy(quantityInputContent)

  // Render logic
  const n = toCount(value)

  return (
    <div className="flex flex-col items-center gap-1.5">
      <label htmlFor={id} className="text-caption text-muted-foreground">
        {label}
        <span className="sr-only">: {of}</span>
      </label>
      <div className="flex items-center gap-1">
        <Button
          type="button"
          variant="outline"
          size="icon-sm"
          aria-label={`${copy.less}: ${label}, ${of}`}
          disabled={n <= 0}
          onClick={() => onChange(String(Math.max(0, n - 1)))}
        >
          <Minus aria-hidden="true" />
        </Button>
        <Input
          id={id}
          size="sm"
          value={value}
          inputMode="numeric"
          placeholder="0"
          className="w-13 px-1 text-center tabular-nums"
          onChange={(e) => onChange(e.target.value)}
        />
        <Button
          type="button"
          variant="outline"
          size="icon-sm"
          aria-label={`${copy.more}: ${label}, ${of}`}
          disabled={n >= max}
          onClick={() => onChange(String(n + 1))}
        >
          <Plus aria-hidden="true" />
        </Button>
      </div>
    </div>
  )
}
