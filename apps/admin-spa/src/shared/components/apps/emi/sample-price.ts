import type { EmiWidgetSettings } from '@commerce/plugin-emi/offer'

/** Sample price for the preview and the No Cost EMI cost hint: ₹25,000. */
const SAMPLE_PAISE = 2_500_000

/** The sample price, or the lowest product price when that is higher (so the preview shows EMI). */
export function samplePaiseOf(form: EmiWidgetSettings): number {
  return Math.max(SAMPLE_PAISE, form.minPricePaise)
}
