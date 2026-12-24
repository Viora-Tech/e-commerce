'use client'

import {
  GOOGLE_REFUND_TYPES,
  GOOGLE_RETURN_FEES,
  GOOGLE_RETURN_METHODS,
  type GoogleReturns,
  type ReturnPolicy,
} from '@commerce/core/returns'
import { Field, FieldLabel } from '@commerce/ui/shadcn/field'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@commerce/ui/shadcn/select'
import SwitchRow from '@/components/fields/switch-row'
import DataCard from '@/components/layout/data-card'
import { googleReturnsContent } from '@/data/returns'
import { useCopy } from '@/hooks/use-copy'
import WholeNumberField from './whole-number-field'

type GoogleReturnsCardProps = {
  policy: ReturnPolicy
  onPatch: (p: Partial<ReturnPolicy>) => void
}

/** The Select's value for "Not stated" (left out of the markup). */
const NONE = 'none'

/** Starting terms from the rest of the page: its window and refund method. */
const startFrom = (policy: ReturnPolicy): GoogleReturns => ({
  accepts: true,
  windowDays: policy.windowDays,
  refundType: policy.refundMethod === 'store_credit' ? 'store_credit' : 'full',
  returnMethod: null,
  returnFees: null,
})

type ChoiceProps<T extends string> = {
  id: string
  label: string
  value: T | null
  options: readonly T[]
  names: Record<T, string>
  notStated: string
  onChange: (v: T | null) => void
}

/** One schema.org choice with "Not stated" first. */
function Choice<T extends string>({
  id,
  label,
  value,
  options,
  names,
  notStated,
  onChange,
}: ChoiceProps<T>) {
  const items = [
    { value: NONE, label: notStated },
    ...options.map((o) => ({ value: o, label: names[o] })),
  ]
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Select
        items={items}
        value={value ?? NONE}
        onValueChange={(v) => {
          const next = String(v ?? NONE)
          onChange(options.includes(next as T) ? (next as T) : null)
        }}
      >
        <SelectTrigger id={id} className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {items.map((i) => (
            <SelectItem key={i.value} value={i.value}>
              {i.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
  )
}

/**
 * Settings → Returns → Returns shown to Google: the written refund policy's terms for the
 * product and store structured data (merchant listings), apart from online return requests.
 * Off (null) keeps the markup made from the online requests switch.
 */
export default function GoogleReturnsCard({ policy, onPatch }: GoogleReturnsCardProps) {
  // Hooks
  const copy = useCopy(googleReturnsContent)

  // Helpers
  const patch = (p: Partial<GoogleReturns>) =>
    onPatch({ shownToGoogle: { ...(policy.shownToGoogle ?? startFrom(policy)), ...p } })

  // Render logic
  const terms = policy.shownToGoogle
  return (
    <DataCard
      title={copy.title}
      subtitle={copy.description}
      id="returns-google-card"
      className="h-auto"
      bodyClassName="flex flex-col gap-4"
    >
      <SwitchRow
        id="google-returns-on"
        label={copy.on}
        description={copy.onHint}
        checked={terms !== null}
        onChange={(on) => onPatch({ shownToGoogle: on ? startFrom(policy) : null })}
        weight="semibold"
        divided
      />
      {terms ? (
        <>
          <SwitchRow
            id="google-returns-accepts"
            label={copy.accepts}
            description={copy.acceptsHint}
            checked={terms.accepts}
            onChange={(accepts) => patch({ accepts })}
            weight="semibold"
            divided
          />
          {terms.accepts ? (
            <div className="grid items-start gap-4 sm:grid-cols-2">
              <WholeNumberField
                id="google-returns-window"
                label={copy.window}
                value={terms.windowDays}
                min={1}
                max={365}
                onChange={(windowDays) => patch({ windowDays })}
              />
              <Choice
                id="google-returns-refund"
                label={copy.refund}
                value={terms.refundType}
                options={GOOGLE_REFUND_TYPES}
                names={copy.refundOptions}
                notStated={copy.notStated}
                onChange={(refundType) => patch({ refundType })}
              />
              <Choice
                id="google-returns-method"
                label={copy.method}
                value={terms.returnMethod}
                options={GOOGLE_RETURN_METHODS}
                names={copy.methodOptions}
                notStated={copy.notStated}
                onChange={(returnMethod) => patch({ returnMethod })}
              />
              <Choice
                id="google-returns-fees"
                label={copy.fees}
                value={terms.returnFees}
                options={GOOGLE_RETURN_FEES}
                names={copy.feeOptions}
                notStated={copy.notStated}
                onChange={(returnFees) => patch({ returnFees })}
              />
            </div>
          ) : null}
        </>
      ) : null}
    </DataCard>
  )
}
