'use client'

import { NativeSelect, NativeSelectOption } from '@commerce/ui/shadcn/native-select'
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
            <NativeSelect
              id={`${id}-delay`}
              value={String(form.delayMinutes)}
              onChange={(e) => onChange({ delayMinutes: Number(e.target.value) })}
            >
              {DELAYS.map((d) => (
                <NativeSelectOption key={d} value={d}>
                  {a.newProduct.delays[d]}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </SettingsRow>
          <SettingsRow
            label={a.newProduct.dailyCap}
            description={a.newProduct.dailyCapHelp}
            htmlFor={`${id}-cap`}
          >
            <NativeSelect
              id={`${id}-cap`}
              value={String(form.postsPerDay)}
              onChange={(e) => onChange({ postsPerDay: Number(e.target.value) })}
            >
              {CAPS.map((n) => (
                <NativeSelectOption key={n} value={String(n)}>
                  {n}
                </NativeSelectOption>
              ))}
            </NativeSelect>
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
            <NativeSelect
              id={`${id}-per-day`}
              value={String(form.postsPerDay)}
              onChange={(e) => onChange({ postsPerDay: Number(e.target.value) })}
            >
              {[1, 2, 3].map((n) => (
                <NativeSelectOption key={n} value={String(n)}>
                  {n}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </SettingsRow>
          <SettingsRow label={a.routine.source} htmlFor={`${id}-source`}>
            <div className="flex flex-col gap-2">
              <NativeSelect
                id={`${id}-source`}
                value={form.productSource}
                onChange={(e) =>
                  onChange({ productSource: e.target.value as AutomationForm['productSource'] })
                }
              >
                {(['newest', 'collection', 'random'] as const).map((s) => (
                  <NativeSelectOption key={s} value={s}>
                    {a.routine.sources[s]}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
              {form.productSource === 'collection' ? (
                <NativeSelect
                  aria-label={a.routine.collection}
                  value={form.collectionId ?? ''}
                  onChange={(e) => onChange({ collectionId: e.target.value || null })}
                >
                  <NativeSelectOption value="">{a.routine.pickCollection}</NativeSelectOption>
                  {collections.map((c) => (
                    <NativeSelectOption key={c.id} value={c.id}>
                      {c.title}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              ) : null}
            </div>
          </SettingsRow>
        </>
      )}
      <SettingsRow label={a.window} description={a.windowHelp}>
        <div className="flex items-center gap-2">
          <NativeSelect
            aria-label={a.window}
            value={form.windowFrom}
            onChange={(e) => onChange({ windowFrom: e.target.value })}
          >
            {HOURS.map((h) => (
              <NativeSelectOption key={h} value={h}>
                {h}
              </NativeSelectOption>
            ))}
          </NativeSelect>
          <span className="text-body text-muted-foreground">{a.and}</span>
          <NativeSelect
            aria-label={a.window}
            value={form.windowTo}
            onChange={(e) => onChange({ windowTo: e.target.value })}
          >
            {[...HOURS.slice(1), '23:59'].map((h) => (
              <NativeSelectOption key={h} value={h}>
                {h}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </div>
      </SettingsRow>
      <SettingsRow label={a.repeat} description={a.repeatHelp} htmlFor={`${id}-repeat`}>
        <NativeSelect
          id={`${id}-repeat`}
          value={String(form.noRepeatDays)}
          onChange={(e) => onChange({ noRepeatDays: Number(e.target.value) })}
        >
          {REPEAT_DAYS.map((d) => (
            <NativeSelectOption key={d} value={String(d)}>
              {a.days(d)}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </SettingsRow>
    </>
  )
}
