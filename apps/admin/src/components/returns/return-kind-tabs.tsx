'use client'

import type { ReturnKind } from '@commerce/core/returns'
import PillTabs from '@/components/layout/pill-tabs'
import { aftercareListContent } from '@/data/aftercare'
import { useCopy } from '@/hooks/use-copy'
import type { api } from '@/lib/api-client'
import { RETURN_KIND_TABS } from '@/lib/return-filter'

type ReturnKindTabsProps = {
  value: ReturnKind | null
  counts: Awaited<ReturnType<typeof api.returns.counts>>
  onChange: (kind: ReturnKind | null) => void
}

/** All, Return, Exchange, Warranty, RTO: over the list once the shop takes more than returns. */
export default function ReturnKindTabs({ value, counts, onChange }: ReturnKindTabsProps) {
  // Hooks
  const copy = useCopy(aftercareListContent)

  return (
    <div className="-mb-2 overflow-x-auto overflow-y-hidden border-b border-border">
      <PillTabs<ReturnKind | null>
        variant="underline"
        label={copy.tabsLabel}
        value={value}
        onChange={onChange}
        tabs={[
          { value: null, label: copy.tabs.all, count: counts.all },
          ...RETURN_KIND_TABS.map((k) => ({ value: k, label: copy.tabs[k], count: counts[k] })),
        ]}
      />
    </div>
  )
}
