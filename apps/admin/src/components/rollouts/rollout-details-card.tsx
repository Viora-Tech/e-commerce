'use client'

import { Field, FieldError, FieldLabel } from '@commerce/ui/shadcn/field'
import { Input } from '@commerce/ui/shadcn/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@commerce/ui/shadcn/select'
import DataCard from '@/components/layout/data-card'
import { rolloutsContent } from '@/data/rollouts'
import { useCopy } from '@/hooks/use-copy'
import type { RolloutFormState } from './rollout-form-state'

type RolloutDetailsCardProps = {
  form: Pick<RolloutFormState, 'name' | 'kind'>
  nameError: boolean
  /** The name stays editable while a rollout runs; the type only before it starts. */
  nameDisabled: boolean
  kindDisabled: boolean
  onChange: (patch: Partial<RolloutFormState>) => void
}

/** Shopify's order in the type select: Launch, then Event. */
const KINDS = ['launch', 'event'] as const

/**
 * Shopify's first rollout card: "Rollout name" with the type select (Launch / Event) beside it.
 * A launch goes live and stays; an event runs between two times.
 */
export default function RolloutDetailsCard({
  form,
  nameError,
  nameDisabled,
  kindDisabled,
  onChange,
}: RolloutDetailsCardProps) {
  // Hooks
  const { kinds, form: copy } = useCopy(rolloutsContent)

  return (
    <DataCard>
      <Field data-invalid={nameError ? true : undefined}>
        <FieldLabel htmlFor="rollout-name">{copy.details.name}</FieldLabel>
        <div className="flex gap-2">
          <Input
            id="rollout-name"
            className="min-w-0 flex-1"
            value={form.name}
            maxLength={120}
            placeholder={copy.details.namePlaceholder}
            disabled={nameDisabled}
            onChange={(e) => onChange({ name: e.target.value })}
          />
          <Select
            value={form.kind}
            disabled={kindDisabled}
            onValueChange={(v) =>
              v !== null && onChange({ kind: v === 'launch' ? 'launch' : 'event' })
            }
          >
            <SelectTrigger
              aria-label={copy.details.kind}
              title={copy.details.kindHelp[form.kind]}
              className="w-32"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {KINDS.map((k) => (
                <SelectItem key={k} value={k}>
                  {kinds[k]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {nameError ? <FieldError>{copy.details.nameError}</FieldError> : null}
      </Field>
    </DataCard>
  )
}
