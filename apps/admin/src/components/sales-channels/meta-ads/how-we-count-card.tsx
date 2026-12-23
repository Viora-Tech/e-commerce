'use client'

import DataCard from '@/components/layout/data-card'
import KeyValueList from '@/components/layout/key-value-list'
import { metaAdsContent } from '@/data/meta-ads'
import { useCopy } from '@/hooks/use-copy'

/** The counting rules in plain words, so the merchant knows why our numbers differ from Meta's. */
export default function HowWeCountCard() {
  // Hooks
  const { howWeCount: copy } = useCopy(metaAdsContent)

  // Render logic
  return (
    <DataCard title={copy.title}>
      <KeyValueList
        variant="grid"
        rows={copy.rows.map((r) => ({ label: r.label, value: r.value }))}
      />
    </DataCard>
  )
}
