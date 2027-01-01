'use client'

import { Slider } from '@commerce/ui/shadcn/slider'
import { useId, useState } from 'react'
import SettingRow from './setting-row'

type SliderFieldProps = {
  label: string
  value: number
  min: number
  max: number
  step: number
  /** The unit inside the number box ("px", "%", "×"). */
  unit: string
  /**
   * What the saved value is multiplied by on screen: 100 shows a 1.2 scale as 120 %. The saved
   * value never changes shape.
   */
  scale?: number | undefined
  help?: string | undefined
  onChange: (value: number) => void
}

/** Decimals the box shows: as many as the step has once scaled (5 → 0, 0.05 → 2). */
function decimalsOf(step: number): number {
  const text = String(Number(step.toPrecision(6)))
  return text.includes('.') ? (text.split('.')[1]?.length ?? 0) : 0
}

/**
 * A range setting, Shopify's (Figma "Editor sidebars · Shopify copy", frames 2 and 4): the name
 * on the left, then the slider with a small number box and its unit right beside it. The box
 * takes a typed number, kept within the range once it is whole.
 */
export default function SliderField({
  label,
  value,
  min,
  max,
  step,
  unit,
  scale = 1,
  help,
  onChange,
}: SliderFieldProps) {
  // Hooks
  const id = useId()
  const [draft, setDraft] = useState<string | null>(null)

  // Helpers
  const clamp = (n: number) => Math.min(max, Math.max(min, n))

  // Event handlers
  const handleSlide = (next: number | readonly number[]) => {
    const n = typeof next === 'number' ? next : next[0]
    if (typeof n === 'number') onChange(n)
  }

  const handleType = (text: string) => {
    setDraft(text)
    const n = Number(text)
    if (text.trim() !== '' && Number.isFinite(n)) {
      const saved = Number((n / scale).toFixed(6))
      if (saved >= min && saved <= max) onChange(saved)
    }
  }

  const handleBlur = () => {
    const n = Number(draft)
    if (draft !== null && draft.trim() !== '' && Number.isFinite(n)) {
      onChange(clamp(Number((n / scale).toFixed(6))))
    }
    setDraft(null)
  }

  // Render logic
  // Rounded to the step, trailing zeros dropped and never "-0": 0, -0.02, 1.1, 120.
  const shown = String(Number((value * scale).toFixed(decimalsOf(step * scale))) || 0)

  return (
    <SettingRow label={label} htmlFor={id} help={help}>
      <div className="flex w-full min-w-0 items-center gap-3">
        <Slider
          value={value}
          min={min}
          max={max}
          step={step}
          onValueChange={handleSlide}
          aria-label={label}
          className="min-w-0 flex-1"
        />
        <span className="flex h-8 w-[4.5rem] shrink-0 items-center gap-1 rounded-lg border border-input bg-input-surface pr-2 shadow-input focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50">
          <input
            id={id}
            inputMode="decimal"
            value={draft ?? shown}
            onChange={(e) => handleType(e.target.value)}
            onBlur={handleBlur}
            className="h-full w-full min-w-0 bg-transparent pl-2 text-right text-caption text-foreground tabular-nums outline-none"
          />
          <span aria-hidden className="text-xs text-muted-foreground">
            {unit}
          </span>
        </span>
      </div>
    </SettingRow>
  )
}
