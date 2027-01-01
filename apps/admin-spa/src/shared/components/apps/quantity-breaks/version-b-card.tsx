'use client'

import { Checkbox } from '@commerce/ui/shadcn/checkbox'
import { Field, FieldLabel } from '@commerce/ui/shadcn/field'
import { RadioGroup } from '@commerce/ui/shadcn/radio-group'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@commerce/ui/shadcn/select'
import MoneyInput from '@/components/fields/money-input'
import RadioOption from '@/components/fields/radio-option'
import DataCard from '@/components/layout/data-card'
import { quantityBreaksContent } from '@/data/quantity-breaks'
import { quantityBreaksExtrasContent } from '@/data/quantity-breaks-extras'
import { useCopy } from '@/hooks/use-copy'
import type { VersionBForm } from './extras-form'

type VersionBCardProps = {
  b: VersionBForm
  /** What A's tiers say, by quantity ("15% off each"), shown beside B's. */
  aWords: Map<number, string>
  hasGift: boolean
  hasAddon: boolean
  onChange: (b: VersionBForm) => void
}

const METHODS = ['none', 'percent', 'fixed', 'price'] as const
type Method = (typeof METHODS)[number]

/** Version B (Figma 1429:2036): other tiers' money, or no deal at all, and which extras it keeps. */
export default function VersionBCard({
  b,
  aWords,
  hasGift,
  hasAddon,
  onChange,
}: VersionBCardProps) {
  // Hooks
  const { test: copy } = useCopy(quantityBreaksExtrasContent)
  const { tiers: tierCopy } = useCopy(quantityBreaksContent)

  // Event handlers
  const handleTier = (quantity: number, patch: Partial<VersionBForm['tiers'][number]>) =>
    onChange({
      ...b,
      tiers: b.tiers.map((t) => (t.quantity === quantity ? { ...t, ...patch } : t)),
    })

  return (
    <DataCard title={copy.newTitle} subtitle={copy.newSubtitle} bodyClassName="flex flex-col gap-4">
      <RadioGroup
        aria-label={copy.kind}
        value={b.kind}
        onValueChange={(v) => onChange({ ...b, kind: v === 'none' ? 'none' : 'deal' })}
        className="flex flex-col gap-2"
      >
        <RadioOption id="qb-b-deal" value="deal" label={copy.otherTiers} />
        <RadioOption id="qb-b-none" value="none" label={copy.noDeal} />
      </RadioGroup>
      {b.kind === 'deal' ? (
        <div className="flex flex-col gap-3">
          {b.tiers.map((t) => (
            <div
              key={t.quantity}
              className="grid grid-cols-[3rem_minmax(0,1fr)_7rem] items-center gap-3 sm:grid-cols-[3rem_10rem_7rem_minmax(0,1fr)]"
            >
              <span className="text-body font-medium tabular-nums">
                {copy.qty} {t.quantity}
              </span>
              <Select
                value={t.method}
                onValueChange={(v) => handleTier(t.quantity, { method: v as Method, value: '' })}
              >
                <SelectTrigger aria-label={`${copy.qty} ${t.quantity}`} className="w-full">
                  <SelectValue>{tierCopy.methods[t.method]}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {METHODS.map((m) => (
                      <SelectItem key={m} value={m}>
                        {tierCopy.methods[m]}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
              <MoneyInput
                currency={t.method === 'fixed' || t.method === 'price'}
                suffix={t.method === 'percent' ? '%' : undefined}
                value={t.method === 'none' ? '' : t.value}
                disabled={t.method === 'none'}
                aria-label={`${tierCopy.methods[t.method]}, ${copy.qty} ${t.quantity}`}
                onChange={(value) => handleTier(t.quantity, { value })}
              />
              <span className="col-span-full truncate text-caption text-muted-foreground sm:col-span-1">
                {copy.had} {aWords.get(t.quantity) ?? '—'}
              </span>
            </div>
          ))}
          {hasGift ? (
            <Field orientation="horizontal">
              <Checkbox
                id="qb-b-gift"
                checked={b.gift}
                onCheckedChange={(on) => onChange({ ...b, gift: on === true })}
              />
              <FieldLabel htmlFor="qb-b-gift" className="font-normal">
                {copy.giftInB}
              </FieldLabel>
            </Field>
          ) : null}
          {hasAddon ? (
            <Field orientation="horizontal">
              <Checkbox
                id="qb-b-addon"
                checked={b.addon}
                onCheckedChange={(on) => onChange({ ...b, addon: on === true })}
              />
              <FieldLabel htmlFor="qb-b-addon" className="font-normal">
                {copy.addonInB}
              </FieldLabel>
            </Field>
          ) : null}
        </div>
      ) : null}
    </DataCard>
  )
}
