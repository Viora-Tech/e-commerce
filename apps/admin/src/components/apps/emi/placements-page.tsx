'use client'

import { emiContent } from '@/data/emi'
import { useCopy } from '@/hooks/use-copy'
import EmiPageFrame from './emi-page-frame'
import EmiPreview from './emi-preview'
import PlacementsCard from './placements-card'
import { samplePaiseOf } from './sample-price'
import ShowsFromList from './shows-from-list'
import { useEmiSettings } from './use-emi-settings'

/**
 * EMI & offers' Placements page (10 Dec 2026): "Where shoppers see it", with each gateway's real
 * starting price under the lowest product price; the live preview on the right.
 */
export default function EmiPlacementsPage() {
  // Hooks
  const copy = useCopy(emiContent)
  const state = useEmiSettings()

  // Render logic
  return (
    <EmiPageFrame
      state={state}
      title={copy.pages.placements.title}
      summary={copy.pages.placements.summary}
      main={(form) => (
        <PlacementsCard
          enabled={form.enabled}
          onEnabled={(enabled) => state.patch({ enabled })}
          placements={form.placements}
          onPlacements={(placements) => state.patch({ placements })}
          offersText={form.offersText}
          onOffersText={(offersText) => state.patch({ offersText })}
          minPricePaise={form.minPricePaise}
          onMinPrice={(minPricePaise) => state.patch({ minPricePaise })}
          minNote={<ShowsFromList settings={form} />}
        />
      )}
      aside={(form) => <EmiPreview form={form} samplePaise={samplePaiseOf(form)} />}
    />
  )
}
