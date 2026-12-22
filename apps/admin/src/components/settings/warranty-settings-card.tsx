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
import { claimGuardContent } from '@/data/claim-guard'
import { useCopy } from '@/hooks/use-copy'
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
  const { limit: limitCopy } = useCopy(claimGuardContent)

  // Helpers
  const patch = (p: Partial<ReturnPolicy['warranty']>) =>
    onPatch({ warranty: { ...policy.warranty, ...p } })
  const patchLimit = (p: Partial<ReturnPolicy['warranty']['limit']>) =>
    patch({ limit: { ...policy.warranty.limit, ...p } })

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
          <div className={GROUP}>
            <SwitchRow
              id="warranty-limit"
              label={limitCopy.on}
              description={limitCopy.onHint}
              checked={rules.limit.enabled}
              onChange={(enabled) => patchLimit({ enabled })}
            />
            {rules.limit.enabled ? (
              <div className="flex max-w-96 flex-wrap items-end gap-2">
                <WholeNumberField
                  id="warranty-limit-claims"
                  label={limitCopy.atMost}
                  suffix={limitCopy.claims}
                  value={rules.limit.claims}
                  min={1}
                  max={50}
                  className="w-40"
                  onChange={(claims) => patchLimit({ claims })}
                />
                <WholeNumberField
                  id="warranty-limit-months"
                  label={limitCopy.within}
                  suffix={limitCopy.months}
                  value={rules.limit.months}
                  min={1}
                  max={36}
                  className="w-40"
                  onChange={(months) => patchLimit({ months })}
                />
              </div>
            ) : null}
          </div>
        </>
      ) : null}
    </DataCard>
  )
}
