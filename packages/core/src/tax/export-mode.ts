/** SOURCE OF TRUTH: the GST regime of an export — WHAT: reads the GST invoices app's export setting and gives the regime an order to a country gets / WHY: a checkout abroad (`createOrder`) and a draft abroad (`convertDraft`, the draft's GST estimate) must zero-rate the same way */
import type { StoreTx } from '@commerce/db'
import { sql } from 'drizzle-orm'
import { isAbroad, type OrderTaxRegime, taxRegimeFor } from '../checkout/address-abroad'

/**
 * The GST invoices app's export setting (`invoice_settings.settings.exportMode`): `igst` when
 * the store pays IGST on exports and claims it back, else `lut` (no row, or the app's default).
 */
export async function storeExportMode(tx: StoreTx, storeId: string): Promise<'lut' | 'igst'> {
  const rows = await tx.execute<{ mode: string | null }>(
    sql`select settings ->> 'exportMode' as mode from invoice_settings where store_id = ${storeId} limit 1`,
  )
  return rows[0]?.mode === 'igst' ? 'igst' : 'lut'
}

/**
 * The regime of an order shipped to `countryCode`: India is domestic GST (no read); abroad is
 * an export, zero-rated under a LUT (`export_lut`, no GST) unless the app says IGST is paid.
 */
export async function exportTaxRegime(
  tx: StoreTx,
  storeId: string,
  countryCode: string | null | undefined,
): Promise<OrderTaxRegime> {
  if (!isAbroad(countryCode)) return 'domestic_gst'
  return taxRegimeFor(countryCode, await storeExportMode(tx, storeId))
}
