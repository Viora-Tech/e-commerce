'use client'

import { FieldLabel } from '@commerce/ui/shadcn/field'
import { Input } from '@commerce/ui/shadcn/input'
import SettingsCard from '@/components/settings/settings-card'

type CostAmountCardProps = {
  /** The card's id (`delivery-cost`, `message-charge`). */
  id: string
  inputId: string
  label: string
  /** The GST line under the input. */
  note: string
  value: string
  onChange: (value: string) => void
  disabled: boolean
}

/** One rupee amount profit counts (default delivery, message charge), with its GST line. */
export default function CostAmountCard({
  id,
  inputId,
  label,
  note,
  value,
  onChange,
  disabled,
}: CostAmountCardProps) {
  return (
    <SettingsCard id={id}>
      <div className="flex flex-col gap-1">
        <FieldLabel htmlFor={inputId}>{label}</FieldLabel>
        <Input
          size="lg"
          id={inputId}
          inputMode="decimal"
          className="w-36"
          value={value}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
        />
        <p className="text-caption text-muted-foreground">{note}</p>
      </div>
    </SettingsCard>
  )
}
