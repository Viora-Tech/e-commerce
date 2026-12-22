'use client'

import { dealItems, type EmiDeals, EmiOffersBlock } from '@commerce/blocks'
import {
  type EmiOffersConfig,
  type EmiWidgetSettings,
  emiDisplayOf,
  emiOfferFor,
} from '@commerce/plugin-emi/offer'
import DataCard from '@/components/layout/data-card'
import { emiContent } from '@/data/emi'
import { useCopy } from '@/hooks/use-copy'
import { formatPaise } from '@/lib/money'
import EmiPreviewFrame from './emi-preview-frame'

type EmiPreviewProps = {
  form: EmiWidgetSettings
  /** The sample product price. */
  samplePaise: number
}

/**
 * The config the storefront would build from these settings, every provider turned on taken as
 * ready (the bank list is not read here, so amounts are the plain estimate from the price).
 */
function previewConfig(form: EmiWidgetSettings): EmiOffersConfig {
  return {
    minPricePaise: form.minPricePaise,
    providers: form.providers.map((id) =>
      id === 'razorpay'
        ? { id, razorpayKeyId: null, minPaise: form.razorpay.minOrderPaise }
        : id === 'snapmint'
          ? { id, terms: null, minPaise: form.snapmint.minOrderPaise }
          : id === 'velocity'
            ? // The plan lives in the Velocity app; the preview shows Pay in 3.
              { id, parts: 3 }
            : { id },
    ),
    display: emiDisplayOf(form),
    placements: form.placements,
  }
}

/**
 * The offers the admin knows without the store's other settings: the bank and card offers typed
 * on the Offers page. The UPI discount, codes and shipping line show on the store.
 */
function previewDeals(form: EmiWidgetSettings): EmiDeals | null {
  // A row with no title yet is dropped on save (`EmiDealsSettingsSchema`), so it is not an offer.
  const bankOffers = form.offers.bankOffers.filter((o) => o.title.trim() !== '')
  if (!form.offers.payment || bankOffers.length === 0) return null
  return { upi: null, bankOffers, discounts: [], shipping: null }
}

/**
 * The live preview beside the settings (10 Dec 2026): the storefront's own EMI & offers widget
 * (`EmiOffersBlock`, "EMI look v2") for a sample price, from the unsaved settings, worked out by
 * the app's offer logic. The banner, card EMI line, offers line and the plans sheet are the
 * store's markup and styles, not an admin sketch.
 */
export default function EmiPreview({ form, samplePaise }: EmiPreviewProps) {
  // Hooks
  const copy = useCopy(emiContent)

  // Render logic
  const p = copy.preview
  const offer =
    form.enabled && form.placements.productPage
      ? emiOfferFor(previewConfig(form), samplePaise)
      : null
  const deals = dealItems(previewDeals(form), samplePaise)
  const price = formatPaise(samplePaise)

  return (
    <DataCard title={p.title} bodyClassName="flex flex-col gap-3">
      <EmiPreviewFrame title={p.product} price={price}>
        {offer ? (
          <EmiOffersBlock context={offer} title={p.product} deals={deals} />
        ) : (
          <span className="text-caption text-[var(--color-muted)]">{p.nothing}</span>
        )}
      </EmiPreviewFrame>
      <p className="text-caption text-muted-foreground">{p.note}</p>
    </DataCard>
  )
}
