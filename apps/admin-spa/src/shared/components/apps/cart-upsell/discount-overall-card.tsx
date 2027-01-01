'use client'

import { Input } from '@commerce/ui/shadcn/input'
import { Label } from '@commerce/ui/shadcn/label'
import { cartUpsellDiscountsContent } from '@/data/cart-upsell-discounts'
import { useCopy } from '@/hooks/use-copy'

type DiscountOverallCardProps = {
  title: string
  code: string
  onChange: (patch: { title?: string; code?: string }) => void
}

const MAX_TITLE = 50
const MAX_CODE = 25

/** Upcart's Overall card: Title (0/50) and Discount code (0/25) side by side. */
export default function DiscountOverallCard({ title, code, onChange }: DiscountOverallCardProps) {
  // Hooks
  const { builder: copy } = useCopy(cartUpsellDiscountsContent)

  // Render logic
  return (
    <div className="grid gap-4 rounded-xl border border-line bg-card p-4 sm:grid-cols-2">
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="cu-d-title">{copy.name}</Label>
        <div className="relative">
          <Input
            id="cu-d-title"
            value={title}
            maxLength={MAX_TITLE}
            placeholder={copy.namePlaceholder}
            className="pr-14"
            onChange={(e) => onChange({ title: e.target.value })}
          />
          <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-caption text-muted-foreground tabular-nums">
            {title.length}/{MAX_TITLE}
          </span>
        </div>
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="cu-d-code">{copy.code}</Label>
        <div className="relative">
          <Input
            id="cu-d-code"
            value={code}
            maxLength={MAX_CODE}
            placeholder={copy.codePlaceholder}
            className="pr-14 font-mono uppercase"
            onChange={(e) => onChange({ code: e.target.value.toUpperCase().replace(/\s/g, '') })}
          />
          <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-caption text-muted-foreground tabular-nums">
            {code.length}/{MAX_CODE}
          </span>
        </div>
        <p className="text-caption text-muted-foreground">{copy.codeHelp}</p>
      </div>
    </div>
  )
}
