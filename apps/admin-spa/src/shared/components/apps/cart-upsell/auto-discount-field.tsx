'use client'

import type { CartDrawerConfig } from '@commerce/core/cart-upsell'
import { Input } from '@commerce/ui/shadcn/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@commerce/ui/shadcn/select'
import MoneyInput from '@/components/fields/money-input'
import { cartUpsellContent } from '@/data/cart-upsell'
import { cartUpsellIdeasContent } from '@/data/cart-upsell-ideas'
import { useCopy } from '@/hooks/use-copy'
import EditorField from './editor-field'
import { paiseToRupees, rupeesToPaise } from './editor-state'

type Upsells = CartDrawerConfig['upsells']

type AutoDiscountFieldProps = {
  upsells: Upsells
  onChange: (patch: Partial<Upsells>) => void
}

/**
 * Automatic mode's discount on suggested products: none, a percent or an amount off ("Add for
 * ₹X less" on the cards). Publish writes it over the products your own picks suggest.
 */
export default function AutoDiscountField({ upsells, onChange }: AutoDiscountFieldProps) {
  // Hooks
  const { upsells: copy } = useCopy(cartUpsellContent)
  const { autoDiscount: ideas } = useCopy(cartUpsellIdeasContent)

  // Event handlers
  const handleKind = (v: string | null) => {
    if (v === null) return
    onChange({
      autoDiscount:
        v === 'percent'
          ? { method: 'percent', value: 1000 }
          : v === 'fixed'
            ? { method: 'fixed', value: 5_000 }
            : null,
    })
  }

  // Render logic
  const d = upsells.autoDiscount
  return (
    <EditorField id="cu-up-auto-discount" label={ideas.label} help={ideas.help}>
      <Select value={d?.method ?? 'none'} onValueChange={handleKind}>
        <SelectTrigger id="cu-up-auto-discount">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="none">{copy.none}</SelectItem>
          <SelectItem value="percent">{copy.percentOff}</SelectItem>
          <SelectItem value="fixed">{copy.amountOff}</SelectItem>
        </SelectContent>
      </Select>
      {d?.method === 'percent' ? (
        <Input
          aria-label={copy.percentOff}
          type="number"
          min={1}
          max={100}
          value={d.value / 100}
          onChange={(e) =>
            onChange({
              autoDiscount: {
                method: 'percent',
                value: Math.min(10_000, Math.max(1, Math.round(Number(e.target.value) * 100))),
              },
            })
          }
        />
      ) : null}
      {d?.method === 'fixed' ? (
        <MoneyInput
          value={paiseToRupees(d.value)}
          onChange={(v) =>
            onChange({
              autoDiscount: { method: 'fixed', value: rupeesToPaise(v) ?? d.value },
            })
          }
        />
      ) : null}
      {d ? <p className="text-caption text-muted-foreground">{ideas.republish}</p> : null}
    </EditorField>
  )
}
