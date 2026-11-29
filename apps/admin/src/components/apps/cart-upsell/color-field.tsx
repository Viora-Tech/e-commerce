'use client'

import { Input } from '@commerce/ui/shadcn/input'
import { useState } from 'react'

type ColorFieldProps = {
  id: string
  label: string
  value: string
  onChange: (hex: string) => void
}

const HEX = /^#[0-9a-fA-F]{6}$/

/** A colour: the swatch opens the picker, the text takes a typed hex (kept only once valid). */
export default function ColorField({ id, label, value, onChange }: ColorFieldProps) {
  // Hooks
  // The parent keys this field by its value, so a preset or the swatch starts it afresh.
  const [typed, setTyped] = useState(value)

  // Event handlers
  const handleText = (e: React.ChangeEvent<HTMLInputElement>) => {
    setTyped(e.target.value)
    if (HEX.test(e.target.value)) onChange(e.target.value.toLowerCase())
  }

  // Render logic
  return (
    <div className="flex items-center gap-2">
      <input
        type="color"
        aria-label={label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="size-8 shrink-0 cursor-pointer rounded-md border border-line bg-transparent p-0.5"
      />
      <label htmlFor={id} className="min-w-0 flex-1 truncate text-body">
        {label}
      </label>
      <Input id={id} value={typed} onChange={handleText} className="w-24 font-mono text-caption" />
    </div>
  )
}
