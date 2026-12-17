'use client'

import { FieldError } from '@commerce/ui/shadcn/field'
import { RadioGroup } from '@commerce/ui/shadcn/radio-group'
import AppliesToPicker from '@/components/discounts/applies-to-picker'
import RadioOption from '@/components/fields/radio-option'
import SwitchRow from '@/components/fields/switch-row'
import DataCard from '@/components/layout/data-card'
import { quantityBreaksContent } from '@/data/quantity-breaks'
import { useCopy } from '@/hooks/use-copy'
import { type DealForm, idsOf } from './deal-form'

type DealProductsCardProps = {
  form: DealForm
  error?: string | undefined
  onChange: (patch: Partial<DealForm>) => void
}

/** Which products show the tiers: picked ones, collections or all; and whether they count together. */
export default function DealProductsCard({ form, error, onChange }: DealProductsCardProps) {
  // Hooks
  const { products: copy } = useCopy(quantityBreaksContent)

  // Render logic
  return (
    <DataCard title={copy.title} subtitle={copy.subtitle} bodyClassName="flex flex-col gap-4">
      <RadioGroup
        aria-label={copy.title}
        value={form.appliesTo}
        onValueChange={(v) => onChange({ appliesTo: v as DealForm['appliesTo'] })}
        className="flex flex-wrap gap-x-5 gap-y-2 [&_[data-slot=field]]:w-auto"
      >
        <RadioOption id="qb-products" value="products" label={copy.specific} />
        <RadioOption id="qb-collections" value="collections" label={copy.collections} />
        <RadioOption id="qb-all" value="all" label={copy.all} />
      </RadioGroup>
      {form.appliesTo === 'all' ? null : (
        <AppliesToPicker
          key={form.appliesTo}
          kind={form.appliesTo}
          ids={idsOf(form)}
          onChange={({ kind, ids }) =>
            onChange({
              appliesTo: kind,
              ...(kind === 'products' ? { productIds: ids } : { collectionIds: ids }),
            })
          }
        />
      )}
      {error ? <FieldError>{error}</FieldError> : null}
      <SwitchRow
        id="qb-together"
        label={copy.together}
        description={copy.togetherHelp}
        checked={form.together}
        onChange={(together) => onChange({ together })}
      />
    </DataCard>
  )
}
