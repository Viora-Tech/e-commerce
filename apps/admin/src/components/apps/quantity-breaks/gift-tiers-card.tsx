'use client'

import { Field, FieldError } from '@commerce/ui/shadcn/field'
import { Input } from '@commerce/ui/shadcn/input'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@commerce/ui/shadcn/select'
import SwitchRow from '@/components/fields/switch-row'
import DataCard from '@/components/layout/data-card'
import { quantityBreaksContent } from '@/data/quantity-breaks'
import { quantityBreaksExtrasContent } from '@/data/quantity-breaks-extras'
import { useCopy } from '@/hooks/use-copy'
import type { DealForm } from './deal-form'
import type { ExtrasErrors, GiftForm, TierGiftForm } from './extras-form'

type GiftTiersCardProps = {
  form: DealForm
  /** The picked gift products' names, by id. */
  titles: Map<string, string>
  errors: ExtrasErrors
  onChange: (gift: Partial<GiftForm>) => void
}

const NONE = 'none'

/** Each tier's gift (one of the picked products, or none) and how many come free with it. */
export default function GiftTiersCard({ form, titles, errors, onChange }: GiftTiersCardProps) {
  // Hooks
  const { gift: copy } = useCopy(quantityBreaksExtrasContent)
  const { tiers: tierCopy } = useCopy(quantityBreaksContent)

  // Event handlers
  const handleTier = (id: string, patch: Partial<TierGiftForm>) => {
    const was = form.gift.byTier[id] ?? { productId: '', count: '1' }
    onChange({ byTier: { ...form.gift.byTier, [id]: { ...was, ...patch } } })
  }

  // Render logic
  const g = form.gift
  return (
    <DataCard
      title={copy.tiersTitle}
      subtitle={copy.tiersSubtitle}
      bodyClassName="flex flex-col gap-3"
    >
      <div
        aria-hidden="true"
        className="hidden grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_5rem] gap-3 text-caption text-muted-foreground sm:grid"
      >
        <span>{copy.tier}</span>
        <span>{copy.gift}</span>
        <span>{copy.count}</span>
      </div>
      {form.tiers.map((t) => {
        const name = t.name.trim() || tierCopy.namePlaceholder(t.quantity)
        const own = g.byTier[t.id]
        const productId =
          own?.productId && g.productIds.includes(own.productId) ? own.productId : ''
        const countError = errors[`giftCount:${t.id}`]
        return (
          <div
            key={t.id}
            className="grid grid-cols-[minmax(0,1fr)_5rem] items-center gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_5rem]"
          >
            <span className="col-span-2 truncate text-body font-medium sm:col-span-1">{name}</span>
            <Select
              value={productId || NONE}
              onValueChange={(v) => handleTier(t.id, { productId: v === NONE ? '' : String(v) })}
              disabled={g.productIds.length === 0}
            >
              <SelectTrigger aria-label={copy.giftOf(name)} className="w-full min-w-0">
                <SelectValue>{productId ? (titles.get(productId) ?? '…') : copy.none}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value={NONE}>{copy.none}</SelectItem>
                  {g.productIds.map((id) => (
                    <SelectItem key={id} value={id}>
                      {titles.get(id) ?? id}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
            <Field data-invalid={countError ? true : undefined}>
              <Input
                inputMode="numeric"
                maxLength={2}
                value={productId ? (own?.count ?? '1') : ''}
                disabled={!productId}
                aria-label={copy.countOf(name)}
                aria-invalid={countError ? true : undefined}
                onChange={(e) => handleTier(t.id, { count: e.target.value.replace(/\D/g, '') })}
              />
            </Field>
            {countError ? <FieldError className="col-span-full">{countError}</FieldError> : null}
          </div>
        )
      })}
      {errors.gift ? <FieldError>{errors.gift}</FieldError> : null}
      <SwitchRow
        id="qb-gift-locked"
        label={copy.showLocked}
        description={copy.showLockedHelp}
        checked={g.showLocked}
        onChange={(showLocked) => onChange({ showLocked })}
      />
    </DataCard>
  )
}
