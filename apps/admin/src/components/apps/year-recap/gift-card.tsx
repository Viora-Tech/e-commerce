'use client'

import type { YearRecapSettings } from '@commerce/core/recap'
import { Checkbox } from '@commerce/ui/shadcn/checkbox'
import { Field, FieldDescription, FieldLabel } from '@commerce/ui/shadcn/field'
import { Input } from '@commerce/ui/shadcn/input'
import DateField from '@/components/fields/date-field'
import { yearRecapContent } from '@/data/year-recap'
import { useCopy } from '@/hooks/use-copy'
import GiftFields from './gift-fields'
import RecapSection from './recap-section'

type GiftCardProps = {
  value: YearRecapSettings
  onChange: (patch: Partial<YearRecapSettings>) => void
}

/** "Thank-you code": the repeat customers' gift, the one-order gift, the end date and the prefix. */
export default function GiftCard({ value, onChange }: GiftCardProps) {
  // Hooks
  const { gift: copy } = useCopy(yearRecapContent)

  // Render logic
  const anyCode = value.gift.kind !== 'none' || value.oneOrderGiftOn
  return (
    <RecapSection title={copy.title} help={copy.help}>
      <p className="text-body font-medium text-ink-strong">{copy.repeatTitle}</p>
      <GiftFields
        id="recap-gift"
        gift={value.gift}
        allowNone
        onChange={(gift) => onChange({ gift })}
      />
      <Field orientation="horizontal" className="border-t border-border pt-4">
        <Checkbox
          id="recap-one-order"
          checked={value.oneOrderGiftOn}
          onCheckedChange={(on) => onChange({ oneOrderGiftOn: on === true })}
          className="mt-0.5"
        />
        <FieldLabel htmlFor="recap-one-order" className="text-body font-normal">
          {copy.oneOrderOn}
        </FieldLabel>
      </Field>
      {value.oneOrderGiftOn ? (
        <div className="pl-6">
          <GiftFields
            id="recap-one-gift"
            gift={value.oneOrderGift}
            allowNone={false}
            onChange={(oneOrderGift) => onChange({ oneOrderGift })}
          />
        </div>
      ) : null}
      {anyCode ? (
        <div className="grid gap-4 border-t border-border pt-4 sm:grid-cols-2">
          <Field>
            <FieldLabel htmlFor="recap-code-ends">{copy.endsOn}</FieldLabel>
            <DateField
              id="recap-code-ends"
              value={value.codeEndsOn}
              onChange={(codeEndsOn) => codeEndsOn && onChange({ codeEndsOn })}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="recap-prefix">{copy.prefix}</FieldLabel>
            <Input
              id="recap-prefix"
              value={value.codePrefix}
              maxLength={12}
              autoComplete="off"
              onChange={(e) =>
                onChange({
                  codePrefix: e.target.value
                    .toUpperCase()
                    .replace(/[^A-Z]/g, '')
                    .slice(0, 12),
                })
              }
            />
            <FieldDescription>{copy.prefixHelp}</FieldDescription>
          </Field>
        </div>
      ) : null}
      {anyCode ? <p className="text-caption text-muted-foreground">{copy.onePer}</p> : null}
    </RecapSection>
  )
}
