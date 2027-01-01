'use client'

import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from '@commerce/ui/shadcn/field'
import { RadioGroup } from '@commerce/ui/shadcn/radio-group'
import DateField from '@/components/fields/date-field'
import DataCard from '@/components/layout/data-card'
import { rolloutsContent } from '@/data/rollouts'
import { useCopy } from '@/hooks/use-copy'
import type { RolloutFormState } from './rollout-form-state'
import RolloutOption from './rollout-option'
import type { TimelineRollout } from './rollout-page-data'
import RolloutTimeline from './rollout-timeline'

type RolloutScheduleCardProps = {
  form: Pick<RolloutFormState, 'kind' | 'startsAt' | 'endsAt' | 'endAction'>
  endError: boolean
  /** The start is fixed once the rollout has started. */
  startDisabled: boolean
  /** The end and what happens at it are fixed once the rollout ended. */
  endDisabled: boolean
  /** Other rollouts, for the timeline strip at the top. */
  timeline: TimelineRollout[]
  /** This rollout, left out of the strip; null while new. */
  rolloutId: string | null
  onChange: (patch: Partial<RolloutFormState>) => void
}

/**
 * When the rollout starts and, for an event, when it ends and what happens then, under
 * Shopify's strip of other rollouts around today.
 */
export default function RolloutScheduleCard({
  form,
  endError,
  startDisabled,
  endDisabled,
  timeline,
  rolloutId,
  onChange,
}: RolloutScheduleCardProps) {
  // Hooks
  const { schedule: copy } = useCopy(rolloutsContent).form

  // Render logic
  const isEvent = form.kind === 'event'

  return (
    <DataCard>
      <FieldGroup>
        <RolloutTimeline
          rollouts={timeline}
          selfId={rolloutId}
          form={form}
          startDisabled={startDisabled}
          endDisabled={endDisabled}
          onPick={onChange}
        />
        <div className="grid gap-4 border-t pt-4 md:grid-cols-2">
          <Field>
            <FieldLabel htmlFor="rollout-start">{copy.start}</FieldLabel>
            <DateField
              mode="datetime"
              id="rollout-start"
              value={form.startsAt}
              disabled={startDisabled}
              onChange={(v) => onChange({ startsAt: v })}
            />
            <FieldDescription>{`${copy.startHelp} ${copy.tz}`}</FieldDescription>
          </Field>
          {isEvent ? (
            <Field data-invalid={endError ? true : undefined}>
              <FieldLabel htmlFor="rollout-end">{copy.end}</FieldLabel>
              <DateField
                mode="datetime"
                id="rollout-end"
                value={form.endsAt}
                min={form.startsAt || undefined}
                disabled={endDisabled}
                aria-invalid={endError ? true : undefined}
                onChange={(v) => onChange({ endsAt: v })}
              />
              {endError ? <FieldError>{copy.endError}</FieldError> : null}
            </Field>
          ) : null}
        </div>
        {isEvent ? (
          <Field>
            <FieldLabel>{copy.atEnd}</FieldLabel>
            <RadioGroup
              value={form.endAction}
              disabled={endDisabled}
              onValueChange={(v) => onChange({ endAction: v === 'apply' ? 'apply' : 'rollback' })}
            >
              <RolloutOption
                id="rollout-end-rollback"
                value="rollback"
                label={copy.rollback}
                help={copy.rollbackHelp}
              />
              <RolloutOption
                id="rollout-end-apply"
                value="apply"
                label={copy.apply}
                help={copy.applyHelp}
              />
            </RadioGroup>
          </Field>
        ) : null}
      </FieldGroup>
    </DataCard>
  )
}
