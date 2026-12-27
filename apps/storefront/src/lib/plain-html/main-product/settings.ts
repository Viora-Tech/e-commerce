import { mainProductSettings, withImportedDefaults } from '@commerce/blocks/plain-product'
import { richtextHtml } from '@commerce/blocks/richtext-html'
import type { PlainSettings } from './types'

/**
 * The `MainProduct` section's settings as the plain writer reads them: the template's saved
 * props over the imported-theme defaults (`withImportedDefaults`) and ours
 * (`mainProductSettings`), with every copy value a string and rich copy sanitised as the React
 * page sanitises it (`richtextNode`). The Rust storefront resolves the same (`settings.rs`).
 */

const str = (v: unknown) => (typeof v === 'string' ? v : '')

/** Body copy as the storefront draws it (`richtextNode`): blank stays blank, else sanitised. */
export const rich = (v: unknown) => (typeof v === 'string' && v.trim() ? richtextHtml(v) : '')

/** `mainProductSettings` of the template's saved props, with every copy value a string. */
export function plainSettings(
  props: Record<string, unknown>,
  rating: { value: number; count: number } | null,
): PlainSettings {
  const s = mainProductSettings(withImportedDefaults({ type: 'MainProduct', props }).props)
  return {
    showEmiHint: s.showEmiHint,
    showTaxNote: s.showTaxNote,
    showSaving: s.showSaving,
    showUpiPrice: s.showUpiPrice,
    showDispatchLine: s.showDispatchLine,
    showDeliveryEstimate: s.showDeliveryEstimate,
    galleryLayout: s.galleryLayout,
    lensZoom: s.lensZoom,
    showVendor: s.showVendor,
    showRating: s.showRating,
    showRatingInvite: s.showRatingInvite,
    showPreorderBadge: s.showPreorderBadge,
    // The stars are the product's real figure, never a typed one (the page overrides these).
    ratingValue: rating?.value ?? 0,
    ratingCount: rating?.count ?? 0,
    showPaymentSignals: s.showPaymentSignals,
    paymentNote: str(s.paymentNote),
    upiPercent: s.upiPercent,
    offerHeading: s.offerHeading,
    offerBody: rich(s.offerBody),
    offerSupportLabel: s.offerSupportLabel,
    offerSupportUrl: s.offerSupportUrl,
    showStockBar: s.showStockBar,
    stockThreshold: s.stockThreshold,
    showPreorderLink: s.showPreorderLink,
    preorderLinkUrl: s.preorderLinkUrl,
    deliveryText: str(s.deliveryText),
    showSpecs: s.showSpecs,
    specFields: s.specFields,
    specRows: s.specRows,
    showDescription: s.showDescription,
    showAccordions: s.showAccordions,
    accordions: s.accordions.map((a) => ({
      title: str(a.title),
      body: rich(a.body),
      metafieldKey: a.metafieldKey,
    })),
    showPolicyPanels: s.showPolicyPanels,
    showTrustBadges: s.showTrustBadges,
    trustBadges: s.trustBadges.map((b) => ({ icon: b.icon, label: str(b.label) })),
    trustWhatsappLabel: str(s.trustWhatsappLabel),
    showAssurance: s.showAssurance,
    assuranceReturns: str(s.assuranceReturns),
    assuranceReturnsPreorder: str(s.assuranceReturnsPreorder),
    showReturnsLine: s.showReturnsLine,
    showWhatsappAsk: s.showWhatsappAsk,
    whatsappNumber: s.whatsappNumber,
    whatsappMessage: s.whatsappMessage,
    showShare: s.showShare,
    uppercaseTitle: s.uppercaseTitle,
    addToCartStyle: s.addToCartStyle,
    trustBadgesLayout: s.trustBadgesLayout,
  }
}
