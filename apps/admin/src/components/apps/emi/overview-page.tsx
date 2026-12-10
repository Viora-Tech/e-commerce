'use client'

import DataCard from '@/components/layout/data-card'
import { emiContent } from '@/data/emi'
import { useCopy } from '@/hooks/use-copy'
import EmiPageFrame from './emi-page-frame'
import EmiPreview from './emi-preview'
import { samplePaiseOf } from './sample-price'
import SetupChecklist from './setup-checklist'
import ShowsFromList from './shows-from-list'
import TryProductCard from './try-product-card'
import { useEmiSettings } from './use-emi-settings'

/**
 * EMI & offers' Overview (10 Dec 2026; the app's first page): the store-wide status, Try a
 * product, and where each gateway starts; on the right the live preview of the saved settings
 * and the setup checklist. Nothing to edit here, so its save bar never opens.
 */
export default function EmiOverviewPage() {
  // Hooks
  const copy = useCopy(emiContent)
  const state = useEmiSettings()

  // Render logic
  return (
    <EmiPageFrame
      state={state}
      title={copy.pages.overview.title}
      summary={copy.pages.overview.summary}
      main={(form) => (
        <>
          <TryProductCard />
          <DataCard title={copy.showsFrom.title} subtitle={copy.showsFrom.help}>
            <ShowsFromList settings={form} />
          </DataCard>
        </>
      )}
      aside={(form, view) => (
        <>
          <EmiPreview form={form} samplePaise={samplePaiseOf(form)} />
          <SetupChecklist providers={view.providers} />
        </>
      )}
    />
  )
}
