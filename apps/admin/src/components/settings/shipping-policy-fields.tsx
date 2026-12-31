'use client'

import type { ShippingPolicySettings } from '@commerce/core'
import { ChevronDown, ChevronRight } from '@commerce/ui/icons'
import { Checkbox } from '@commerce/ui/shadcn/checkbox'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@commerce/ui/shadcn/collapsible'
import { Field, FieldLabel } from '@commerce/ui/shadcn/field'
import { Textarea } from '@commerce/ui/shadcn/textarea'
import SwitchRow from '@/components/fields/switch-row'
import { shippingSettingsContent } from '@/data/shipping'
import { useCopy, useRegion } from '@/hooks/use-copy'
import { orderWeekdays } from '@/lib/region'
import ReturnAddressFields from './return-address-fields'
import SettingsCard from './settings-card'
import SettingsRow from './settings-row'
import SettingsTextRow from './settings-text-row'

type ShippingPolicyFieldsProps = {
  value: ShippingPolicySettings
  onChange: (next: ShippingPolicySettings) => void
  /** Open More options and bring the ship-from address into view (Create shipment's Edit). */
  focusAddress?: boolean | undefined
}

const toDays = (selected: number[]) =>
  [...new Set(selected)].filter((n) => n >= 1 && n <= 7).sort((a, b) => a - b)

const clampDays = (raw: string, fallback: number) => {
  const n = Number.parseInt(raw, 10)
  return Number.isFinite(n) && n >= 1 && n <= 30 ? n : fallback
}

/** An empty box clears the handling days (null: the structured data keeps 0–1). */
const handlingDays = (raw: string, fallback: number | null) => {
  if (raw.trim() === '') return null
  const n = Number.parseInt(raw, 10)
  return Number.isFinite(n) && n >= 0 && n <= 30 ? n : fallback
}

const clampRupees = (raw: string, fallback: number) => {
  const n = Number.parseInt(raw, 10)
  return Number.isFinite(n) && n >= 0 ? n : fallback
}

type WeekdayPickerProps = {
  name: string
  legend: string
  description?: string | undefined
  selected: number[]
  onChange: (days: number[]) => void
}

/** Seven checkboxes in a row. */
function WeekdayPicker({ name, legend, description, selected, onChange }: WeekdayPickerProps) {
  // Hooks
  const copy = useCopy(shippingSettingsContent)
  const region = useRegion()

  // Helpers
  const toggle = (day: number, on: boolean) =>
    onChange(toDays(on ? [...selected, day] : selected.filter((d) => d !== day)))

  return (
    <SettingsRow label={legend} description={description}>
      <div className="flex flex-wrap gap-x-5 gap-y-2">
        {orderWeekdays(copy.weekdays, region).map((d) => {
          const id = `${name}-${d.value}`
          return (
            <Field key={d.value} orientation="horizontal" className="w-auto">
              <Checkbox
                id={id}
                checked={selected.includes(d.value)}
                onCheckedChange={(v) => toggle(d.value, Boolean(v))}
              />
              <FieldLabel htmlFor={id} className="font-normal">
                {d.label}
              </FieldLabel>
            </Field>
          )
        })}
      </div>
    </SettingsRow>
  )
}

type TextFieldProps = {
  id: string
  label: string
  value: string
  onChange: (v: string) => void
  help?: string | undefined
  type?: 'text' | 'number'
}

function TextField({ id, label, value, onChange, help, type = 'text' }: TextFieldProps) {
  return (
    <SettingsTextRow
      id={id}
      label={label}
      description={help}
      value={value}
      onChange={onChange}
      type={type}
    />
  )
}

/** "When orders go out" on Settings › Shipping: the everyday dispatch fields, the rest under More options. */
export default function ShippingPolicyFields({
  value,
  onChange,
  focusAddress = false,
}: ShippingPolicyFieldsProps) {
  // Hooks
  const { policy: p } = useCopy(shippingSettingsContent)

  // Helpers
  const set = <K extends keyof ShippingPolicySettings>(k: K, v: ShippingPolicySettings[K]) =>
    onChange({ ...value, [k]: v })

  return (
    <SettingsCard title={p.heading} description={p.intro}>
      <TextField
        id="policy-origin"
        label={p.originPincode}
        value={value.originPincode}
        onChange={(v) => set('originPincode', v)}
      />
      <TextField
        id="policy-cutoff"
        label={p.cutoff}
        value={value.cutoff}
        onChange={(v) => set('cutoff', v)}
        help={p.cutoffHelp}
      />
      <WeekdayPicker
        name="working"
        legend={p.workingDays}
        selected={value.workingDays}
        onChange={(d) => set('workingDays', d)}
      />
      <SettingsRow label={p.holidays} description={p.holidaysHelp} htmlFor="policy-holidays">
        <Textarea
          size="lg"
          id="policy-holidays"
          rows={3}
          value={value.holidays.join('\n')}
          onChange={(e) =>
            set(
              'holidays',
              e.target.value
                .split('\n')
                .map((h) => h.trim())
                .filter(Boolean),
            )
          }
        />
      </SettingsRow>
      <SwitchRow
        id="policy-cod"
        label={p.codAllowed}
        checked={value.codAllowed}
        onChange={(codAllowed) => set('codAllowed', codAllowed)}
        weight="semibold"
        divided
      />
      <SwitchRow
        id="policy-insure-default"
        label={p.insureByDefault}
        description={p.insureByDefaultHelp}
        checked={value.insureByDefault}
        onChange={(on) => set('insureByDefault', on)}
        weight="semibold"
        divided
      />
      <SwitchRow
        id="policy-send-to-panel"
        label={p.sendToPanelOnFailure}
        description={p.sendToPanelOnFailureHelp}
        checked={value.sendToPanelOnFailure}
        onChange={(on) => set('sendToPanelOnFailure', on)}
        weight="semibold"
        divided
      />
      <Collapsible defaultOpen={focusAddress}>
        <CollapsibleTrigger className="group flex w-fit items-center gap-1.5 text-body font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <ChevronDown aria-hidden="true" className="hidden size-4 group-data-[panel-open]:block" />
          <ChevronRight aria-hidden="true" className="size-4 group-data-[panel-open]:hidden" />
          {p.more}
          <span className="font-normal text-muted-foreground">· {p.moreHelp}</span>
        </CollapsibleTrigger>
        <CollapsibleContent>
          <div className="mt-4 flex flex-col">
            <WeekdayPicker
              name="delivery"
              legend={p.deliveryDays}
              description={p.deliveryDaysHelp}
              selected={value.deliveryDays}
              onChange={(d) => set('deliveryDays', d)}
            />
            <TextField
              id="policy-min-transit"
              type="number"
              label={p.minTransit}
              value={String(value.defaultMinTransitDays)}
              onChange={(v) =>
                set('defaultMinTransitDays', clampDays(v, value.defaultMinTransitDays))
              }
            />
            <TextField
              id="policy-max-transit"
              type="number"
              label={p.maxTransit}
              value={String(value.defaultMaxTransitDays)}
              onChange={(v) =>
                set('defaultMaxTransitDays', clampDays(v, value.defaultMaxTransitDays))
              }
              help={p.transitHelp}
            />
            <TextField
              id="policy-min-handling"
              type="number"
              label={p.handlingMin}
              value={value.handlingMinDays == null ? '' : String(value.handlingMinDays)}
              onChange={(v) => set('handlingMinDays', handlingDays(v, value.handlingMinDays))}
            />
            <TextField
              id="policy-max-handling"
              type="number"
              label={p.handlingMax}
              value={value.handlingMaxDays == null ? '' : String(value.handlingMaxDays)}
              onChange={(v) => set('handlingMaxDays', handlingDays(v, value.handlingMaxDays))}
              help={p.handlingHelp}
            />
            <ReturnAddressFields
              value={value.warehouse}
              onChange={(warehouse) => set('warehouse', warehouse)}
              focus={focusAddress}
            />
            <TextField
              id="policy-insurance"
              type="number"
              label={p.insuranceThreshold}
              value={String(Math.round(value.insuranceThresholdPaise / 100))}
              onChange={(v) => set('insuranceThresholdPaise', clampRupees(v, 0) * 100)}
              help={p.insuranceThresholdHelp}
            />
            <TextField
              id="policy-low-wallet"
              type="number"
              label={p.lowWalletBalance}
              value={String(Math.round(value.lowWalletBalancePaise / 100))}
              onChange={(v) => set('lowWalletBalancePaise', clampRupees(v, 500) * 100)}
              help={p.lowWalletBalanceHelp}
            />
          </div>
        </CollapsibleContent>
      </Collapsible>
    </SettingsCard>
  )
}
