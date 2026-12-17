'use client'

import { MAX_DEAL_TIERS } from '@commerce/core/quantity-breaks'
import { Plus } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import { Button } from '@commerce/ui/shadcn/button'
import { FieldError } from '@commerce/ui/shadcn/field'
import { RadioGroup } from '@commerce/ui/shadcn/radio-group'
import DataCard from '@/components/layout/data-card'
import SortableStack from '@/components/layout/sortable-stack'
import { reorderLabels } from '@/data/common'
import { quantityBreaksContent } from '@/data/quantity-breaks'
import { useCopy } from '@/hooks/use-copy'
import { type DealErrors, type DealForm, nextTier, type TierForm } from './deal-form'
import { TIER_GRID } from './tier-grid'
import DealTierRow from './tier-row'

type DealTiersCardProps = {
  form: DealForm
  errors: DealErrors
  onChange: (patch: Partial<DealForm>) => void
}

/** The deal's tiers, one row each, in the order the cards show; the radio picks the first shown. */
export default function DealTiersCard({ form, errors, onChange }: DealTiersCardProps) {
  // Hooks
  const { tiers: copy } = useCopy(quantityBreaksContent)
  const sortLabels = useCopy(reorderLabels)

  // Event handlers
  const handleTier = (id: string, patch: Partial<TierForm>) =>
    onChange({ tiers: form.tiers.map((t) => (t.id === id ? { ...t, ...patch } : t)) })
  const handleRemove = (id: string) => {
    const tiers = form.tiers.filter((t) => t.id !== id)
    const defaultId = form.defaultId === id ? (tiers[0]?.id ?? '') : form.defaultId
    onChange({ tiers, defaultId })
  }

  // Render logic
  const heads = [copy.quantity, copy.name, copy.drop, copy.amount, copy.label, copy.badge]
  return (
    <DataCard title={copy.title} subtitle={copy.subtitle} bodyClassName="flex flex-col gap-3">
      <RadioGroup
        aria-label={copy.default}
        value={form.defaultId}
        onValueChange={(v) => onChange({ defaultId: String(v) })}
        className="gap-0"
      >
        <div
          aria-hidden="true"
          className={cn(TIER_GRID, 'hidden text-caption text-muted-foreground lg:grid')}
        >
          <span />
          {heads.map((h) => (
            <span key={h}>{h}</span>
          ))}
          <span className="text-center">{copy.default}</span>
        </div>
        <SortableStack
          items={form.tiers}
          onReorder={(tiers) => onChange({ tiers })}
          getTitle={(t) => t.name || copy.tier(t.quantity)}
          labels={sortLabels}
          className="flex flex-col"
          renderItem={(t, { handle, isDragging }) => (
            <DealTierRow
              tier={t}
              position={form.tiers.indexOf(t) + 1}
              picked={t.id === form.defaultId}
              dragging={isDragging}
              handle={handle}
              quantityError={errors[`quantity:${t.id}`]}
              valueError={errors[`value:${t.id}`]}
              onChange={(patch) => handleTier(t.id, patch)}
              onRemove={form.tiers.length > 1 ? () => handleRemove(t.id) : undefined}
            />
          )}
        />
      </RadioGroup>
      {errors.tiers ? <FieldError>{errors.tiers}</FieldError> : null}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Button
          type="button"
          variant="outline"
          disabled={form.tiers.length >= MAX_DEAL_TIERS}
          onClick={() => onChange({ tiers: [...form.tiers, nextTier(form.tiers)] })}
        >
          <Plus aria-hidden="true" />
          {copy.add}
        </Button>
        <p className="min-w-56 flex-1 text-caption text-muted-foreground">
          {copy.help} {copy.beyond}
        </p>
      </div>
    </DataCard>
  )
}
