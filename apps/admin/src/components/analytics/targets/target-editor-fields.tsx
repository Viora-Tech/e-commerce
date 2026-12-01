'use client'

import { cn } from '@commerce/ui/lib/utils'
import { Field, FieldDescription, FieldError, FieldLabel } from '@commerce/ui/shadcn/field'
import { Input } from '@commerce/ui/shadcn/input'
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
} from '@commerce/ui/shadcn/input-group'
import { analyticsTargetsContent } from '@/data/analytics-targets'
import { useCopy } from '@/hooks/use-copy'
import { DASH_CARD } from '../analytics-styles'
import { amountUnit } from './target-format'
import TargetMetricPicker from './target-metric-picker'
import TargetMonthPicker from './target-month-picker'
import type { TargetDraft } from './target-types'

type TargetEditorFieldsProps = {
  draft: TargetDraft
  onChange: (patch: Partial<TargetDraft>) => void
  /** Field errors, shown once Save was tried. */
  errors: { metric: boolean; amount: boolean; name: boolean }
}

/** Create target's left card: Metric, Target amount, Time period and Target name, as in Shopify. */
export default function TargetEditorFields({ draft, onChange, errors }: TargetEditorFieldsProps) {
  // Hooks
  const copy = useCopy(analyticsTargetsContent)

  // Render logic
  const unit = amountUnit(draft.metric)

  return (
    <div className={cn(DASH_CARD, 'gap-4')}>
      <Field data-invalid={errors.metric || undefined}>
        <FieldLabel htmlFor="target-metric">{copy.metric}</FieldLabel>
        <TargetMetricPicker
          id="target-metric"
          value={draft.metric}
          invalid={errors.metric}
          onChange={(metric) => onChange({ metric })}
        />
        {errors.metric ? <FieldError>{copy.errors.metric}</FieldError> : null}
      </Field>
      <Field data-invalid={errors.amount || undefined}>
        <FieldLabel htmlFor="target-amount">{copy.amount}</FieldLabel>
        <InputGroup>
          {unit === 'money' ? (
            <InputGroupAddon>
              <InputGroupText>₹</InputGroupText>
            </InputGroupAddon>
          ) : null}
          <InputGroupInput
            id="target-amount"
            inputMode="decimal"
            autoComplete="off"
            value={draft.amount}
            aria-invalid={errors.amount || undefined}
            onChange={(e) => onChange({ amount: e.target.value.replace(/[^\d.,]/g, '') })}
          />
          {unit === 'percent' ? (
            <InputGroupAddon align="inline-end">
              <InputGroupText>%</InputGroupText>
            </InputGroupAddon>
          ) : null}
        </InputGroup>
        {errors.amount ? (
          <FieldError>{copy.errors.amount}</FieldError>
        ) : (
          <FieldDescription>{copy.amountHelp}</FieldDescription>
        )}
      </Field>
      <Field>
        <FieldLabel htmlFor="target-period">{copy.period}</FieldLabel>
        <TargetMonthPicker
          id="target-period"
          value={draft.month}
          onChange={(month) => onChange({ month })}
        />
        <FieldDescription>{copy.periodHelp}</FieldDescription>
      </Field>
      <Field data-invalid={errors.name || undefined}>
        <FieldLabel htmlFor="target-name">{copy.name}</FieldLabel>
        <Input
          id="target-name"
          value={draft.name}
          maxLength={120}
          autoComplete="off"
          aria-invalid={errors.name || undefined}
          onChange={(e) => onChange({ name: e.target.value, named: true })}
        />
        {errors.name ? <FieldError>{copy.errors.name}</FieldError> : null}
      </Field>
    </div>
  )
}
