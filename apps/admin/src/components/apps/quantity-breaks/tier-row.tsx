'use client'

import { Trash2 } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import { Button } from '@commerce/ui/shadcn/button'
import { FieldError } from '@commerce/ui/shadcn/field'
import { Input } from '@commerce/ui/shadcn/input'
import { RadioGroupItem } from '@commerce/ui/shadcn/radio-group'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@commerce/ui/shadcn/select'
import type { ReactNode } from 'react'
import MoneyInput from '@/components/fields/money-input'
import { quantityBreaksContent } from '@/data/quantity-breaks'
import { useCopy } from '@/hooks/use-copy'
import type { TierForm, TierMethod } from './deal-form'
import { TIER_GRID } from './tier-grid'

type DealTierRowProps = {
  tier: TierForm
  /** 1 for the first row, for the fields' names. */
  position: number
  picked: boolean
  dragging: boolean
  handle: ReactNode
  quantityError?: string | undefined
  valueError?: string | undefined
  onChange: (patch: Partial<TierForm>) => void
  /** Left out for the only tier. */
  onRemove?: (() => void) | undefined
}

const METHODS = ['none', 'percent', 'fixed', 'price'] as const

/** One tier: how many, its name, the price drop, the words on its card and whether it shows first. */
export default function DealTierRow({
  tier,
  position,
  picked,
  dragging,
  handle,
  quantityError,
  valueError,
  onChange,
  onRemove,
}: DealTierRowProps) {
  // Hooks
  const { tiers: copy } = useCopy(quantityBreaksContent)

  // Helpers
  const named = (field: string) => copy.of(field, position)

  // Render logic
  const name = tier.name.trim() || copy.tier(tier.quantity)
  return (
    <div
      className={cn(
        TIER_GRID,
        'items-center rounded-md py-2',
        picked && 'bg-muted/60',
        dragging && 'bg-card shadow-lift',
      )}
    >
      <span className="flex justify-center">{handle}</span>
      <Input
        inputMode="numeric"
        maxLength={3}
        value={tier.quantity}
        aria-label={named(copy.quantity)}
        aria-invalid={quantityError ? true : undefined}
        onChange={(e) => onChange({ quantity: e.target.value.replace(/\D/g, '') })}
      />
      <Input
        value={tier.name}
        maxLength={40}
        aria-label={named(copy.name)}
        placeholder={copy.namePlaceholder(tier.quantity)}
        onChange={(e) => onChange({ name: e.target.value })}
      />
      <span className="col-span-4 col-start-2 row-start-2 grid grid-cols-2 gap-2 lg:contents">
        <Select
          value={tier.method}
          onValueChange={(v) => onChange({ method: v as TierMethod, value: '' })}
        >
          <SelectTrigger aria-label={named(copy.drop)} className="w-full">
            <SelectValue>{copy.methods[tier.method]}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {METHODS.map((m) => (
              <SelectItem key={m} value={m}>
                {copy.methods[m]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {tier.method === 'none' ? (
          <span aria-hidden="true" className="self-center text-center text-muted-foreground">
            –
          </span>
        ) : (
          <MoneyInput
            currency={tier.method !== 'percent'}
            suffix={tier.method === 'percent' ? '%' : undefined}
            value={tier.value}
            invalid={valueError ? true : undefined}
            aria-label={named(copy.amount)}
            onChange={(value) => onChange({ value })}
          />
        )}
        <Input
          value={tier.label}
          maxLength={40}
          aria-label={named(copy.label)}
          placeholder={copy.labelPlaceholder}
          onChange={(e) => onChange({ label: e.target.value })}
        />
        <Input
          value={tier.badge}
          maxLength={24}
          aria-label={named(copy.badge)}
          placeholder={copy.badgePlaceholder}
          onChange={(e) => onChange({ badge: e.target.value })}
        />
      </span>
      <span className="col-start-4 row-start-1 flex justify-center lg:col-auto lg:row-auto">
        <RadioGroupItem value={tier.id} aria-label={copy.makeDefault(name)} />
      </span>
      <span className="col-start-5 row-start-1 flex justify-center lg:col-auto lg:row-auto">
        {onRemove ? (
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={copy.remove(name)}
            onClick={onRemove}
          >
            <Trash2 />
          </Button>
        ) : null}
      </span>
      {quantityError || valueError ? (
        <FieldError className="col-span-full pl-8">
          {[quantityError, valueError].filter(Boolean).join('. ')}
        </FieldError>
      ) : null}
    </div>
  )
}
