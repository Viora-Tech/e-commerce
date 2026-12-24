'use client'

import type { RecapGift } from '@commerce/core/recap'
import { Field, FieldLabel } from '@commerce/ui/shadcn/field'
import { RadioGroup } from '@commerce/ui/shadcn/radio-group'
import MoneyInput from '@/components/fields/money-input'
import RadioOption from '@/components/fields/radio-option'
import { yearRecapContent } from '@/data/year-recap'
import { useCopy } from '@/hooks/use-copy'

type GiftFieldsProps = {
  id: string
  gift: RecapGift
  onChange: (gift: RecapGift) => void
  /** Offer "No code, just the recap" (the repeat customers' gift; one-order gifts turn off with their tick box). */
  allowNone: boolean
}

/** Rupees as typed ("300") to paise; blank or bad input is 0. */
const toPaise = (rupees: string) => Math.max(0, Math.round(Number(rupees || 0) * 100))
const toRupees = (paise: number) => String(paise / 100)

/** One gift: percent, fixed rupees or none, with its value and the order minimum. */
export default function GiftFields({ id, gift, onChange, allowNone }: GiftFieldsProps) {
  // Hooks
  const { gift: copy } = useCopy(yearRecapContent)

  // Render logic
  const kinds = allowNone
    ? (['percent', 'fixed', 'none'] as const)
    : (['percent', 'fixed'] as const)
  return (
    <div className="flex flex-col gap-4">
      <RadioGroup
        aria-label={copy.repeatTitle}
        value={gift.kind}
        onValueChange={(v) => onChange({ ...gift, kind: v as RecapGift['kind'] })}
      >
        {kinds.map((k) => (
          <RadioOption key={k} id={`${id}-${k}`} value={k} label={copy[k]} />
        ))}
      </RadioGroup>
      {gift.kind === 'none' ? null : (
        <div className="grid gap-4 sm:grid-cols-2">
          {gift.kind === 'percent' ? (
            <Field>
              <FieldLabel htmlFor={`${id}-percent`}>{copy.percentLabel}</FieldLabel>
              <MoneyInput
                id={`${id}-percent`}
                currency={false}
                suffix="%"
                value={String(gift.percent)}
                onChange={(v) =>
                  onChange({
                    ...gift,
                    percent: Math.min(90, Math.max(1, Math.round(Number(v) || 1))),
                  })
                }
              />
            </Field>
          ) : (
            <Field>
              <FieldLabel htmlFor={`${id}-amount`}>{copy.amountLabel}</FieldLabel>
              <MoneyInput
                id={`${id}-amount`}
                value={toRupees(gift.amountPaise)}
                onChange={(v) => onChange({ ...gift, amountPaise: Math.max(100, toPaise(v)) })}
              />
            </Field>
          )}
          <Field>
            <FieldLabel htmlFor={`${id}-min`}>{copy.minLabel}</FieldLabel>
            <MoneyInput
              id={`${id}-min`}
              value={toRupees(gift.minSubtotalPaise)}
              onChange={(v) => onChange({ ...gift, minSubtotalPaise: toPaise(v) })}
            />
          </Field>
        </div>
      )}
    </div>
  )
}
