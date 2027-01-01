'use client'

import { Checkbox } from '@commerce/ui/shadcn/checkbox'
import { useState } from 'react'
import { toast } from 'sonner'
import SectionHead from '@/components/layout/section-head'
import { cartUpsellDiscountsContent } from '@/data/cart-upsell-discounts'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'

type Combos = { products: boolean; order: boolean; shipping: boolean }

type DiscountCombosCardProps = {
  initial: Combos
}

const KINDS = ['products', 'order', 'shipping'] as const

/**
 * Upcart's Discount combinations: three ticks (product, order, shipping discounts), each with
 * its line. A tick saves at once and applies to every discount the app made.
 */
export default function DiscountCombosCard({ initial }: DiscountCombosCardProps) {
  // Hooks
  const { combos: copy, done, failed } = useCopy(cartUpsellDiscountsContent)
  const [value, setValue] = useState(initial)
  const [busy, setBusy] = useState(false)

  // Event handlers
  const handleTick = async (kind: (typeof KINDS)[number], on: boolean) => {
    const next = { ...value, [kind]: on }
    setValue(next)
    setBusy(true)
    try {
      await api.cartUpsell.saveCombinations(next)
      toast.success(done.combos)
    } catch (err) {
      setValue(value)
      toast.error(errorText(err, failed))
    } finally {
      setBusy(false)
    }
  }

  // Render logic
  return (
    <section className="flex flex-col gap-3">
      <SectionHead title={copy.title} intro={copy.intro} />
      <div className="flex flex-col gap-3 rounded-xl border border-line bg-card p-4">
        {KINDS.map((k) => (
          <div key={k} className="flex items-start gap-3">
            <Checkbox
              id={`cu-combo-${k}`}
              checked={value[k]}
              disabled={busy}
              onCheckedChange={(on) => handleTick(k, on === true)}
              className="mt-0.5"
            />
            <label htmlFor={`cu-combo-${k}`} className="flex flex-col gap-0.5">
              <span className="text-body">{copy[k]}</span>
              <span className="text-caption text-muted-foreground">{copy[`${k}Help`]}</span>
            </label>
          </div>
        ))}
      </div>
    </section>
  )
}
