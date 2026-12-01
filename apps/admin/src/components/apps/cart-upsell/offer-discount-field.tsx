'use client'

import type { CartOfferDiscount } from '@commerce/core/cart-upsell'
import { Input } from '@commerce/ui/shadcn/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@commerce/ui/shadcn/select'
import MoneyInput from '@/components/fields/money-input'
import { cartUpsellExtrasContent } from '@/data/cart-upsell-extras'
import { useCopy } from '@/hooks/use-copy'
import EditorField from './editor-field'
import { paiseToRupees, rupeesToPaise } from './editor-state'

type OfferDiscountFieldProps = {
  id: string
  label: string
  help?: string | undefined
  value: CartOfferDiscount | null
  onChange: (next: CartOfferDiscount | null) => void
}

/** An offer's discount: none, percent off or an amount off (rupees typed, paise kept). */
export default function OfferDiscountField({
  id,
  label,
  help,
  value,
  onChange,
}: OfferDiscountFieldProps) {
  // Hooks
  const {
    offers: { bundles: copy },
  } = useCopy(cartUpsellExtrasContent)

  // Event handlers
  const handleKind = (v: string | null) => {
    if (v === null) return
    onChange(
      v === 'percent'
        ? { method: 'percent', value: 1000 }
        : v === 'fixed'
          ? { method: 'fixed', value: 10_000 }
          : null,
    )
  }

  // Render logic
  return (
    <EditorField id={id} label={label} help={help}>
      <Select value={value?.method ?? 'none'} onValueChange={handleKind}>
        <SelectTrigger id={id}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="none">{copy.none}</SelectItem>
          <SelectItem value="percent">{copy.percent}</SelectItem>
          <SelectItem value="fixed">{copy.fixed}</SelectItem>
        </SelectContent>
      </Select>
      {value?.method === 'percent' ? (
        <Input
          aria-label={copy.percent}
          type="number"
          min={1}
          max={100}
          value={value.value / 100}
          onChange={(e) =>
            onChange({
              method: 'percent',
              value: Math.min(10_000, Math.max(1, Math.round(Number(e.target.value) * 100))),
            })
          }
        />
      ) : null}
      {value?.method === 'fixed' ? (
        <MoneyInput
          value={paiseToRupees(value.value)}
          onChange={(v) => onChange({ method: 'fixed', value: rupeesToPaise(v) ?? value.value })}
        />
      ) : null}
    </EditorField>
  )
}
