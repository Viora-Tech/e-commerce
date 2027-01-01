'use client'

import { Alert, AlertDescription } from '@commerce/ui/shadcn/alert'
import { Field, FieldGroup, FieldLabel } from '@commerce/ui/shadcn/field'
import { Input } from '@commerce/ui/shadcn/input'
import AppliesToPicker from '@/components/discounts/applies-to-picker'
import SwitchRow from '@/components/fields/switch-row'
import DataCard from '@/components/layout/data-card'
import { quantityBreaksExtrasContent } from '@/data/quantity-breaks-extras'
import { useCopy } from '@/hooks/use-copy'
import type { DealForm } from './deal-form'
import { type ExtrasErrors, type GiftForm, MAX_GIFT_PRODUCTS } from './extras-form'
import GiftTiersCard from './gift-tiers-card'
import { useExtraProducts } from './use-extra-products'

type GiftTabProps = {
  form: DealForm
  errors: ExtrasErrors
  onChange: (patch: Partial<DealForm>) => void
}

/**
 * The deal's Gift tab (Figma 1428:27012): the switch, up to 3 gift products, each tier's gift and
 * how many, and the words on the card. Out of stock the gift hides and the deal still works
 * (owner, 23 Dec 2026), so that is said, not asked.
 */
export default function GiftTab({ form, errors, onChange }: GiftTabProps) {
  // Hooks
  const { gift: copy } = useCopy(quantityBreaksExtrasContent)
  const titles = useExtraProducts(form.gift.productIds)

  // Event handlers
  const handleGift = (patch: Partial<GiftForm>) => onChange({ gift: { ...form.gift, ...patch } })

  // Render logic
  const g = form.gift
  return (
    <>
      <DataCard title={copy.title} subtitle={copy.subtitle}>
        <SwitchRow
          id="qb-gift-on"
          label={copy.switch}
          checked={g.enabled}
          onChange={(enabled) => handleGift({ enabled })}
        />
      </DataCard>
      <DataCard title={copy.productsTitle} subtitle={copy.productsSubtitle}>
        <AppliesToPicker
          kind="products"
          ids={g.productIds}
          onChange={({ kind, ids }) => {
            if (kind === 'products') handleGift({ productIds: ids.slice(0, MAX_GIFT_PRODUCTS) })
          }}
        />
      </DataCard>
      <GiftTiersCard form={form} titles={titles} errors={errors} onChange={handleGift} />
      <DataCard title={copy.outTitle} subtitle={copy.outBody}>
        <Alert>
          <AlertDescription>{copy.invoice}</AlertDescription>
        </Alert>
      </DataCard>
      <DataCard title={copy.wordsTitle} subtitle={copy.wordsSubtitle}>
        <FieldGroup className="grid gap-4 sm:grid-cols-2">
          <Field>
            <FieldLabel htmlFor="qb-gift-line">{copy.line}</FieldLabel>
            <Input
              id="qb-gift-line"
              value={g.line}
              maxLength={40}
              placeholder={copy.linePlaceholder}
              onChange={(e) => handleGift({ line: e.target.value })}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="qb-gift-tag">{copy.tag}</FieldLabel>
            <Input
              id="qb-gift-tag"
              value={g.tag}
              maxLength={16}
              placeholder={copy.tagPlaceholder}
              onChange={(e) => handleGift({ tag: e.target.value })}
            />
          </Field>
        </FieldGroup>
      </DataCard>
    </>
  )
}
