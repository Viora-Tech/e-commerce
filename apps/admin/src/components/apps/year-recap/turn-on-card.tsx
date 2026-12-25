'use client'

import type { YearRecapSettings } from '@commerce/core/recap'
import { Field, FieldLabel } from '@commerce/ui/shadcn/field'
import SelectField from '@/components/apps/back-in-stock/select-field'
import DateField from '@/components/fields/date-field'
import SwitchRow from '@/components/fields/switch-row'
import { yearRecapContent } from '@/data/year-recap'
import { useCopy } from '@/hooks/use-copy'
import RecapSection from './recap-section'

type TurnOnCardProps = {
  value: YearRecapSettings
  onChange: (patch: Partial<YearRecapSettings>) => void
}

/** "Turn on": the page switch, which year the recap covers, and when the links stop. */
export default function TurnOnCard({ value, onChange }: TurnOnCardProps) {
  // Hooks
  const { turnOn: copy } = useCopy(yearRecapContent)

  // Render logic
  const now = new Date().getFullYear()
  const years = [now, now - 1].map((y) => ({ value: String(y), label: copy.yearOption(y) }))
  return (
    <RecapSection title={copy.title} help={copy.help}>
      <SwitchRow
        id="recap-enabled"
        label={copy.label}
        description={copy.labelHelp}
        checked={value.enabled}
        onChange={(enabled) => onChange({ enabled })}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField
          id="recap-year"
          label={copy.year}
          value={String(value.year)}
          options={years}
          onChange={(y) => onChange({ year: Number(y) })}
        />
        <Field>
          <FieldLabel htmlFor="recap-link-ends">{copy.linkEnds}</FieldLabel>
          <DateField
            id="recap-link-ends"
            value={value.linkEndsOn}
            onChange={(linkEndsOn) => linkEndsOn && onChange({ linkEndsOn })}
          />
        </Field>
      </div>
    </RecapSection>
  )
}
