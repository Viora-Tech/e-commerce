'use client'

import { MAX_DEAL_ADDONS } from '@commerce/core/quantity-breaks'
import { Alert, AlertDescription } from '@commerce/ui/shadcn/alert'
import { Field, FieldError, FieldGroup, FieldLabel } from '@commerce/ui/shadcn/field'
import { Input } from '@commerce/ui/shadcn/input'
import { RadioGroup } from '@commerce/ui/shadcn/radio-group'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@commerce/ui/shadcn/select'
import AppliesToPicker from '@/components/discounts/applies-to-picker'
import MoneyInput from '@/components/fields/money-input'
import RadioOption from '@/components/fields/radio-option'
import SwitchRow from '@/components/fields/switch-row'
import DataCard from '@/components/layout/data-card'
import { quantityBreaksContent } from '@/data/quantity-breaks'
import { quantityBreaksExtrasContent } from '@/data/quantity-breaks-extras'
import { useCopy } from '@/hooks/use-copy'
import type { DealForm } from './deal-form'
import type { AddonForm, AddonItemForm, ExtrasErrors } from './extras-form'

type AddonTabProps = {
  form: DealForm
  errors: ExtrasErrors
  onChange: (patch: Partial<DealForm>) => void
}

const METHODS = ['price', 'percent', 'fixed'] as const

/**
 * The deal's Add-on tab (Figma 1429:1430): the switch, up to 3 add-on products each with its deal
 * price, from which tier they show, and the words on the tick box. Never ticked when the page
 * opens and never counted toward a tier (owner, 23 Dec 2026), so neither is a choice here.
 */
export default function AddonTab({ form, errors, onChange }: AddonTabProps) {
  // Hooks
  const { addon: copy } = useCopy(quantityBreaksExtrasContent)
  const { tiers: tierCopy } = useCopy(quantityBreaksContent)

  // Event handlers
  const handleAddon = (patch: Partial<AddonForm>) =>
    onChange({ addon: { ...form.addon, ...patch } })
  const handlePicked = (ids: string[]) => {
    const kept = ids.slice(0, MAX_DEAL_ADDONS)
    const items = kept.map(
      (productId): AddonItemForm =>
        form.addon.items.find((i) => i.productId === productId) ?? {
          productId,
          method: 'price',
          value: '',
        },
    )
    handleAddon({ items })
  }
  const handleItem = (productId: string, patch: Partial<AddonItemForm>) =>
    handleAddon({
      items: form.addon.items.map((i) => (i.productId === productId ? { ...i, ...patch } : i)),
    })

  const tierName = (id: string) => {
    const t = form.tiers.find((x) => x.id === id)
    return t ? t.name.trim() || tierCopy.namePlaceholder(t.quantity) : ''
  }
  // Render logic
  const a = form.addon
  return (
    <>
      <DataCard title={copy.title} subtitle={copy.subtitle}>
        <SwitchRow
          id="qb-addon-on"
          label={copy.switch}
          checked={a.enabled}
          onChange={(enabled) => handleAddon({ enabled })}
        />
      </DataCard>
      <DataCard title={copy.productsTitle} subtitle={copy.productsSubtitle}>
        <AppliesToPicker
          kind="products"
          ids={a.items.map((i) => i.productId)}
          onChange={({ kind, ids }) => {
            if (kind === 'products') handlePicked(ids)
          }}
          rowExtra={(item) => {
            const own = a.items.find((i) => i.productId === item.id)
            if (!own) return null
            const index = a.items.indexOf(own)
            const error = errors[`addon:${index}`]
            return (
              <span className="flex flex-col gap-1">
                <span className="grid grid-cols-[8rem_7rem] gap-2">
                  <Select
                    value={own.method}
                    onValueChange={(v) =>
                      handleItem(own.productId, { method: v as AddonItemForm['method'], value: '' })
                    }
                  >
                    <SelectTrigger aria-label={copy.dropOf(item.title)} className="w-full">
                      <SelectValue>{copy.methods[own.method]}</SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        {METHODS.map((m) => (
                          <SelectItem key={m} value={m}>
                            {copy.methods[m]}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                  <MoneyInput
                    currency={own.method !== 'percent'}
                    suffix={own.method === 'percent' ? '%' : undefined}
                    value={own.value}
                    invalid={error ? true : undefined}
                    aria-label={copy.amountOf(item.title)}
                    onChange={(value) => handleItem(own.productId, { value })}
                  />
                </span>
                {error ? <FieldError>{error}</FieldError> : null}
              </span>
            )
          }}
        />
      </DataCard>
      <DataCard title={copy.showsTitle} bodyClassName="flex flex-col gap-4">
        <RadioGroup
          aria-label={copy.showsTitle}
          value={a.fromId ? 'from' : 'every'}
          onValueChange={(v) =>
            handleAddon({
              fromId: v === 'from' ? (form.tiers[1]?.id ?? form.tiers[0]?.id ?? '') : '',
            })
          }
          className="flex flex-col gap-2"
        >
          <RadioOption id="qb-addon-every" value="every" label={copy.every} />
          <RadioOption id="qb-addon-from" value="from" label={copy.from} />
        </RadioGroup>
        {a.fromId ? (
          <Field className="max-w-72">
            <FieldLabel>{copy.fromTier}</FieldLabel>
            <Select value={a.fromId} onValueChange={(v) => handleAddon({ fromId: String(v) })}>
              <SelectTrigger aria-label={copy.fromTier} className="w-full">
                <SelectValue>{tierName(a.fromId)}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {form.tiers.map((t) => (
                    <SelectItem key={t.id} value={t.id}>
                      {tierName(t.id)}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </Field>
        ) : null}
        <Alert>
          <AlertDescription>{copy.rules}</AlertDescription>
        </Alert>
      </DataCard>
      <DataCard title={copy.wordsTitle}>
        <FieldGroup className="grid gap-4 sm:grid-cols-2">
          <Field>
            <FieldLabel htmlFor="qb-addon-title">{copy.boxTitle}</FieldLabel>
            <Input
              id="qb-addon-title"
              value={a.title}
              maxLength={60}
              placeholder={copy.boxTitlePlaceholder}
              onChange={(e) => handleAddon({ title: e.target.value })}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="qb-addon-line">{copy.boxLine}</FieldLabel>
            <Input
              id="qb-addon-line"
              value={a.line}
              maxLength={60}
              placeholder={copy.boxLinePlaceholder}
              onChange={(e) => handleAddon({ line: e.target.value })}
            />
          </Field>
          <Field className="sm:col-span-2">
            <FieldLabel htmlFor="qb-addon-tag">{copy.boxTag}</FieldLabel>
            <Input
              id="qb-addon-tag"
              value={a.tag}
              maxLength={16}
              placeholder={copy.boxTagPlaceholder}
              onChange={(e) => handleAddon({ tag: e.target.value })}
            />
          </Field>
        </FieldGroup>
      </DataCard>
    </>
  )
}
