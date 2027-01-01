'use client'

import DataCard from '@/components/layout/data-card'
import KeyValueList from '@/components/layout/key-value-list'
import { quantityBreaksContent } from '@/data/quantity-breaks'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { type DealForm, idsOf, readyTiers } from './deal-form'
import { scopeLine, tiersLine } from './deal-words'

type DealSummaryCardProps = {
  form: DealForm
  /** Since the deal began; null for a new one. */
  numbers: { orders: number; addedPaise: number } | null
}

/** The deal at a glance, from the unsaved form, with what it brought in so far. */
export default function DealSummaryCard({ form, numbers }: DealSummaryCardProps) {
  // Hooks
  const copy = useCopy(quantityBreaksContent)
  const f = useFormat()

  // Render logic
  const c = copy.summary
  const first = form.tiers.find((t) => t.id === form.defaultId)
  const firstName = first ? first.name || copy.tiers.namePlaceholder(first.quantity) : null
  return (
    <DataCard title={c.title} className="h-auto">
      <KeyValueList
        variant="grid"
        rows={[
          { label: c.products, value: scopeLine(form.appliesTo, idsOf(form).length, copy) },
          { label: c.tiers, value: tiersLine(readyTiers(form), copy, f) },
          { label: c.defaultTier, value: firstName },
          { label: c.counts, value: form.together ? c.countsTogether : c.countsEach },
          { label: c.worksWith, value: c.worksWithValue },
          { label: c.notWith, value: c.notWithValue },
          { label: c.orders, value: numbers && f.number(numbers.orders), hidden: !numbers },
          { label: c.added, value: numbers && f.moneyWhole(numbers.addedPaise), hidden: !numbers },
        ]}
      />
    </DataCard>
  )
}
