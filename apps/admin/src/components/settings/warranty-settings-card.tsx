'use client'

import {
  type ReturnPolicy,
  WARRANTY_LENGTH_MAX,
  WARRANTY_UNITS,
  type WarrantyUnit,
} from '@commerce/core/returns'
import { Checkbox } from '@commerce/ui/shadcn/checkbox'
import { Field, FieldDescription, FieldLabel } from '@commerce/ui/shadcn/field'
import SwitchRow from '@/components/fields/switch-row'
import OptionSelect from '@/components/landed-cost/option-select'
import DataCard from '@/components/layout/data-card'
import { aftercareSettingsContent } from '@/data/aftercare-settings'
import { useCopy } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import { routes } from '@/lib/routes'
import SettingsLinkRow from './settings-link-row'
import WholeNumberField from './whole-number-field'

type WarrantySettingsCardProps = {
  policy: ReturnPolicy
  onPatch: (p: Partial<ReturnPolicy>) => void
}

const PROOF = ['photos', 'video', 'invoice'] as const
const GROUP = 'flex flex-col gap-4 border-t border-hairline pt-5'

/** Settings → Returns: warranty claims, the usual length, and what a claim must show. */
export default function WarrantySettingsCard({ policy, onPatch }: WarrantySettingsCardProps) {
  // Hooks
  const { warranty: copy } = useCopy(aftercareSettingsContent)
  // The count is a hint: a failed read only leaves it out.
  const { data } = useLoad(
    async () => (policy.warranty.enabled ? api.aftercare.listWarrantyRules() : null),
    [policy.warranty.enabled],
  )

  // Helpers
  const patch = (p: Partial<ReturnPolicy['warranty']>) =>
    onPatch({ warranty: { ...policy.warranty, ...p } })

  // Render logic
  const rules = policy.warranty
  const on = rules.enabled

  return (
    <DataCard
      title={copy.title}
      id="returns-warranty-card"
      className="h-auto"
      bodyClassName="flex flex-col gap-5"
    >
      <SwitchRow
        id="returns-warranty"
        label={copy.on}
        description={copy.onHint}
        checked={on}
        onChange={(enabled) => patch({ enabled })}
      />
      {on ? (
        <>
          <div className={GROUP}>
            <div className="flex flex-col gap-2">
              <div className="flex max-w-80 items-end gap-2">
                <WholeNumberField
                  id="warranty-length"
                  label={copy.length}
                  value={rules.length}
                  min={1}
                  max={WARRANTY_LENGTH_MAX}
                  onChange={(length) => patch({ length })}
                />
                <Field className="max-w-36">
                  <FieldLabel htmlFor="warranty-unit" className="sr-only">
                    {copy.unitLabel}
                  </FieldLabel>
                  <OptionSelect<WarrantyUnit>
                    id="warranty-unit"
                    options={WARRANTY_UNITS}
                    labels={copy.units}
                    value={rules.unit}
                    onChange={(unit) => patch({ unit })}
                  />
                </Field>
              </div>
              <FieldDescription>{copy.lengthHint}</FieldDescription>
            </div>
            <div className="overflow-hidden rounded-lg border border-border">
              <SettingsLinkRow
                href={routes.settings.warrantyLength()}
                title={copy.byItem}
                description={copy.byItemHint}
                value={data && data.rules.length > 0 ? copy.rules(data.rules.length) : undefined}
              />
            </div>
          </div>
          <div className={GROUP}>
            <SwitchRow
              id="warranty-serial"
              label={copy.serial}
              description={copy.serialHint}
              checked={rules.askSerial}
              onChange={(askSerial) => patch({ askSerial })}
            />
            <fieldset className="flex flex-col gap-3">
              <legend className="mb-3 text-body font-medium text-ink-strong">{copy.proof}</legend>
              {PROOF.map((key) => (
                <Field key={key} orientation="horizontal">
                  <Checkbox
                    id={`warranty-proof-${key}`}
                    checked={rules.proof[key]}
                    onCheckedChange={(v) => patch({ proof: { ...rules.proof, [key]: v === true } })}
                  />
                  <FieldLabel htmlFor={`warranty-proof-${key}`} className="font-normal">
                    {copy.proofOptions[key]}
                  </FieldLabel>
                </Field>
              ))}
            </fieldset>
          </div>
        </>
      ) : null}
    </DataCard>
  )
}
