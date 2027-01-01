'use client'

import DataCard from '@/components/layout/data-card'
import { emiContent } from '@/data/emi'
import { useCopy } from '@/hooks/use-copy'
import EmiPageFrame from './emi-page-frame'
import EmiPreview from './emi-preview'
import GatewaysCard from './gateways-card'
import { samplePaiseOf } from './sample-price'
import ShowsFromList from './shows-from-list'
import { useEmiSettings } from './use-emi-settings'

/**
 * EMI & offers' Gateways page (10 Dec 2026): the Payment gateways card (Razorpay, Snapmint,
 * Cashfree, each opening to its settings and lowest order amount); on the right where each one
 * starts and the live preview.
 */
export default function EmiGatewaysPage() {
  // Hooks
  const copy = useCopy(emiContent)
  const state = useEmiSettings()

  // Render logic
  return (
    <EmiPageFrame
      state={state}
      title={copy.pages.gateways.title}
      summary={copy.pages.gateways.summary}
      main={(form) => (
        <GatewaysCard
          statusOf={state.statusOf}
          providers={form.providers}
          onToggle={state.toggleProvider}
          razorpay={form.razorpay}
          onRazorpay={(razorpay) => state.patch({ razorpay })}
          snapmint={form.snapmint}
          onSnapmint={(snapmint) => state.patch({ snapmint })}
          samplePaise={samplePaiseOf(form)}
        />
      )}
      aside={(form) => (
        <>
          <DataCard title={copy.showsFrom.title} subtitle={copy.showsFrom.help}>
            <ShowsFromList settings={form} />
          </DataCard>
          <EmiPreview form={form} samplePaise={samplePaiseOf(form)} />
        </>
      )}
    />
  )
}
