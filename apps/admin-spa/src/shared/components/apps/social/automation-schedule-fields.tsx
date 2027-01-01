'use client'

import ChoiceSelect from '@/components/apps/shared/choice-select'
import SettingsRow from '@/components/settings/settings-row'
import { socialSetupContent } from '@/data/social-setup'
import { useCopy } from '@/hooks/use-copy'
import { type AutomationForm, HOURS } from './automation-form'
import DayPicker from './day-picker'

type AutomationScheduleFieldsProps = {
  form: AutomationForm
  collections: { id: string; title: string }[]
  onChange: (patch: Partial<AutomationForm>) => void
}

const DELAYS = ['0', '30', '60', '180', '1440'] as const
const CAPS = [1, 2, 3, 5, 10, 20]
const REPEAT_DAYS = [0, 7, 14, 30, 60, 90]

/**
 * The timing rows of one automation: delay and daily cap (new product) or days, posts a day and
 * which products (routine); then posting hours and the repeat gap for both.
 */
export default function AutomationScheduleFields({
  form,
  collections,
  onChange,
}: AutomationScheduleFieldsProps) {
  // Hooks
  const { automations: a } = useCopy(socialSetupContent)

  // Render logic
  const id = `social-${form.kind}`

  return (
    <>
      {form.kind === 'new_product' ? (
        <>
          <SettingsRow
            label={a.newProduct.delay}
            description={a.newProduct.delayHelp}
            htmlFor={`${id}-delay`}
          >
            <ChoiceSelect
              id={`${id}-delay`}
              value={String(form.delayMinutes)}
              onChange={(v) => onChange({ delayMinutes: Number(v) })}
              options={[
                ...DELAYS.map((d) => ({ value: String(d), label: a.newProduct.delays[d] })),
              ]}
            />
          </SettingsRow>
          <SettingsRow
            label={a.newProduct.dailyCap}
            description={a.newProduct.dailyCapHelp}
            htmlFor={`${id}-cap`}
          >
            <ChoiceSelect
              id={`${id}-cap`}
              value={String(form.postsPerDay)}
              onChange={(v) => onChange({ postsPerDay: Number(v) })}
              options={[...CAPS.map((n) => ({ value: String(n), label: String(n) }))]}
            />
          </SettingsRow>
        </>
      ) : (
        <>
          <SettingsRow
            label={a.routine.days}
            description={a.routine.perWeek(new Set(form.days).size * form.postsPerDay)}
          >
            <DayPicker
              label={a.routine.days}
              value={form.days}
              onChange={(days) => onChange({ days })}
            />
          </SettingsRow>
          <SettingsRow label={a.routine.perDay} htmlFor={`${id}-per-day`}>
            <ChoiceSelect
              id={`${id}-per-day`}
              value={String(form.postsPerDay)}
              onChange={(v) => onChange({ postsPerDay: Number(v) })}
              options={[...[1, 2, 3].map((n) => ({ value: String(n), label: String(n) }))]}
            />
          </SettingsRow>
          <SettingsRow label={a.routine.source} htmlFor={`${id}-source`}>
            <div className="flex flex-col gap-2">
              <ChoiceSelect
                id={`${id}-source`}
                value={form.productSource}
                onChange={(v) => onChange({ productSource: v as AutomationForm['productSource'] })}
                options={[
                  ...(['newest', 'collection', 'random'] as const).map((s) => ({
                    value: String(s),
                    label: a.routine.sources[s],
                  })),
                ]}
              />
              {form.productSource === 'collection' ? (
                <ChoiceSelect
                  aria-label={a.routine.collection}
                  value={form.collectionId ?? ''}
                  onChange={(v) => onChange({ collectionId: v || null })}
                  options={[
                    { value: '', label: a.routine.pickCollection },
                    ...collections.map((c) => ({ value: String(c.id), label: c.title })),
                  ]}
                />
              ) : null}
            </div>
          </SettingsRow>
        </>
      )}
      <SettingsRow label={a.window} description={a.windowHelp}>
        <div className="flex items-center gap-2">
          <ChoiceSelect
            aria-label={a.window}
            value={form.windowFrom}
            onChange={(v) => onChange({ windowFrom: v })}
            options={[...HOURS.map((h) => ({ value: String(h), label: String(h) }))]}
          />
          <span className="text-body text-muted-foreground">{a.and}</span>
          <ChoiceSelect
            aria-label={a.window}
            value={form.windowTo}
            onChange={(v) => onChange({ windowTo: v })}
            options={[
              ...[...HOURS.slice(1), '23:59'].map((h) => ({ value: String(h), label: String(h) })),
            ]}
          />
        </div>
      </SettingsRow>
      <SettingsRow label={a.repeat} description={a.repeatHelp} htmlFor={`${id}-repeat`}>
        <ChoiceSelect
          id={`${id}-repeat`}
          value={String(form.noRepeatDays)}
          onChange={(v) => onChange({ noRepeatDays: Number(v) })}
          options={[...REPEAT_DAYS.map((d) => ({ value: String(d), label: a.days(d) }))]}
        />
      </SettingsRow>
    </>
  )
}
