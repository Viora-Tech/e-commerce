'use client'

import { WARRANTY_LENGTH_MAX, WARRANTY_UNITS, type WarrantyUnit } from '@commerce/core/returns'
import { Checkbox } from '@commerce/ui/shadcn/checkbox'
import { Field, FieldDescription, FieldLabel } from '@commerce/ui/shadcn/field'
import { Input } from '@commerce/ui/shadcn/input'
import SwitchRow from '@/components/fields/switch-row'
import OptionSelect from '@/components/landed-cost/option-select'
import { aftercareSettingsContent } from '@/data/aftercare-settings'
import { askRulesContent } from '@/data/returns'
import { useCopy } from '@/hooks/use-copy'

/** What one rule allows; `length` stays the typed text so an empty box can be fixed. */
export type AskRuleValue = {
  refund: boolean
  exchange: boolean
  length: string
  unit: WarrantyUnit
  askSerial: boolean
}

type AskRuleFieldsProps = {
  /** Prefix for the control ids, so two dialogs never share one. */
  id: string
  value: AskRuleValue
  onChange: (next: AskRuleValue) => void
  /** The shop's exchanges switch: off, the exchange switch is shown off and locked. */
  exchangesOn: boolean
  /** The line under "Refund allowed" (the defaults row says what turning it off means). */
  refundHint?: string
}

/** A whole number of 0 up to the longest warranty; 0 is "no warranty". */
export const lengthOk = (raw: string): boolean => {
  const n = Number(raw)
  return raw.trim() !== '' && Number.isInteger(n) && n >= 0 && n <= WARRANTY_LENGTH_MAX
}

/** Refund, exchange and warranty of one "What customers can ask for" rule. */
export default function AskRuleFields({
  id,
  value,
  onChange,
  exchangesOn,
  refundHint,
}: AskRuleFieldsProps) {
  // Hooks
  const { dialog: copy } = useCopy(askRulesContent)
  const { warranty } = useCopy(aftercareSettingsContent)

  // Helpers
  const patch = (p: Partial<AskRuleValue>) => onChange({ ...value, ...p })

  // Render logic
  const covered = lengthOk(value.length) && Number(value.length) > 0

  return (
    <div className="flex flex-col gap-5">
      <SwitchRow
        id={`${id}-refund`}
        label={copy.refund}
        description={refundHint ?? copy.refundHint}
        checked={value.refund}
        onChange={(refund) => patch({ refund })}
        weight="medium"
      />
      <SwitchRow
        id={`${id}-exchange`}
        label={copy.exchange}
        description={exchangesOn ? copy.exchangeHint : copy.exchangesOff}
        checked={exchangesOn && value.exchange}
        disabled={!exchangesOn}
        onChange={(exchange) => patch({ exchange })}
        weight="medium"
      />
      <div className="flex flex-col gap-2">
        <div className="flex items-end gap-2">
          <Field className="max-w-28">
            <FieldLabel htmlFor={`${id}-length`}>{copy.length}</FieldLabel>
            <Input
              id={`${id}-length`}
              type="number"
              inputMode="numeric"
              min={0}
              max={WARRANTY_LENGTH_MAX}
              value={value.length}
              aria-invalid={!lengthOk(value.length)}
              onChange={(e) => patch({ length: e.target.value })}
            />
          </Field>
          <Field className="max-w-44">
            <FieldLabel htmlFor={`${id}-unit`} className="sr-only">
              {copy.unit}
            </FieldLabel>
            <OptionSelect<WarrantyUnit>
              id={`${id}-unit`}
              options={WARRANTY_UNITS}
              labels={warranty.units}
              value={value.unit}
              onChange={(unit) => patch({ unit })}
            />
          </Field>
        </div>
        <FieldDescription>{copy.lengthHint}</FieldDescription>
      </div>
      {covered ? (
        <Field orientation="horizontal">
          <Checkbox
            id={`${id}-serial`}
            checked={value.askSerial}
            onCheckedChange={(v) => patch({ askSerial: v === true })}
          />
          <FieldLabel htmlFor={`${id}-serial`} className="font-normal">
            {copy.serial}
          </FieldLabel>
        </Field>
      ) : null}
    </div>
  )
}
