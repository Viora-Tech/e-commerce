'use client'

import { Input } from '@commerce/ui/shadcn/input'

type RupeeInputProps = {
  id: string
  /** The amount in paise. */
  valuePaise: number
  onChange: (paise: number) => void
}

/** Whole rupees, up to ₹10,00,000. */
const MAX_RUPEES = 1_000_000

/** A whole-rupee amount field with a ₹ in front, stored in paise. */
export default function RupeeInput({ id, valuePaise, onChange }: RupeeInputProps) {
  // Event handlers
  const handleChange = (value: string) => {
    const rupees = Math.min(MAX_RUPEES, Number(value.replace(/\D/g, '')) || 0)
    onChange(rupees * 100)
  }

  // Render logic
  return (
    <div className="relative max-w-40">
      <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-body text-muted-foreground">
        ₹
      </span>
      <Input
        id={id}
        inputMode="numeric"
        className="pl-7"
        value={String(Math.round(valuePaise / 100))}
        onChange={(e) => handleChange(e.target.value)}
      />
    </div>
  )
}
