/** SOURCE OF TRUTH: previewDraftGst — WHAT: the "GST (estimated)" line on the draft editor, from the lines as typed (not yet saved) / WHY: the merchant sees the tax inside the bill before converting; converting bills each line at the same rate (resolveLines snapshots it) */
import { store } from '@commerce/db'
import { eq } from 'drizzle-orm'
import type { OrderTaxRegime } from '../checkout/address-abroad'
import type { StoreContext } from '../context'
import { StoreAddressSchema } from '../settings/general'
import { type DraftGstEstimate, estimateDraftGst } from '../tax/draft-gst'
import { exportTaxRegime } from '../tax/export-mode'
import { parseStoreTax } from '../tax/settings'
import { type DraftInput, resolveLines } from './drafts'

export async function previewDraftGst(
  ctx: StoreContext,
  input: {
    lines: DraftInput['lines']
    totalPaise: number
    reductionPaise: number
    stateCode: string | null
    /** The shipping country; abroad is an export, zero-rated under a LUT (`exportTaxRegime`). */
    countryCode?: string | null | undefined
  },
): Promise<DraftGstEstimate & { regime: OrderTaxRegime }> {
  const regime = await exportTaxRegime(ctx.tx, ctx.storeId, input.countryCode)
  if (regime === 'export_lut') return { taxPaise: 0, ratePercent: 0, inclusive: true, regime }
  const [s] = await ctx.tx
    .select({ address: store.address, gstRatePercent: store.gstRatePercent, apps: store.apps })
    .from(store)
    .where(eq(store.id, ctx.storeId))
  const lines = await resolveLines(ctx, input.lines)
  const storeAddress = StoreAddressSchema.safeParse(s?.address ?? {})
  const estimate = estimateDraftGst({
    lines: lines.map((l) => ({
      grossPaise: l.quantity * l.unitPricePaise,
      ratePercent: l.gstRatePercent,
      // An untaxed variant already carries rate 0 from resolveLines.
      taxable: true,
      giftCard: l.giftCard,
    })),
    storeRatePercent: s?.gstRatePercent ?? 18,
    tax: parseStoreTax(s?.apps),
    totalPaise: input.totalPaise,
    reductionPaise: input.reductionPaise,
    // An export paying IGST has no Indian state: IGST, as `routeAndBillDraft` bills it.
    shipToState: regime === 'domestic_gst' ? input.stateCode : null,
    storeState: storeAddress.success ? storeAddress.data.state : null,
  })
  return { ...estimate, regime }
}
