/** SOURCE OF TRUTH: importCourierBill, readCourierBill
 * WHAT:  the merchant uploads a courier's billing or wallet export (.xlsx or .csv) and Koomerce
 *        records each AWB's bill on its shipment (applyBilledCharges): Delhivery's wallet export
 *        as downloaded, or any courier's bill in simple columns (simple-bill.ts).
 * WHY:   couriers without a billed-charge API (Delhivery B2C, RapidShyp and most others) still
 *        re-weigh and re-charge; this is how profit and Weight disputes learn of it.
 * WHERE: api shipments.importCourierBill (Weight disputes page, the Delhivery app).
 */
import type { StoreTx } from '@commerce/db'
import type { BilledCharge } from '@commerce/shipping'
import { parseCsv } from '../../catalog/import-csv'
import { CommerceError } from '../../errors'
import { applyBilledCharges, type BillApplyResult } from '../billed-charges'
import { delhiveryWalletBills, isDelhiveryWallet } from './delhivery-wallet'
import { simpleBillColumns, simpleBills } from './simple-bill'
import { isZip, xlsxSheets } from './xlsx'

/** Raw upload cap: a year of Delhivery wallet rows is well under 2 MB. */
export const COURIER_BILL_MAX_BYTES = 8_000_000

export type CourierBillFormat = 'delhivery_wallet' | 'simple'

/** The upload is not a bill this reader knows; the message says what to upload instead. */
export class CourierBillUnreadable extends CommerceError {
  constructor(message: string) {
    super('COURIER_BILL_UNREADABLE', message)
  }
}

/** The file's tables (one per sheet, header row first): an .xlsx, else CSV text. */
function courierBillTables(bytes: Uint8Array): string[][][] {
  if (bytes.length > COURIER_BILL_MAX_BYTES) {
    throw new CourierBillUnreadable('The file is too large. Export a shorter date range.')
  }
  if (isZip(bytes)) {
    try {
      return xlsxSheets(bytes).map((s) => s.rows)
    } catch (err) {
      throw new CourierBillUnreadable(
        err instanceof Error && err.message ? err.message : 'The spreadsheet could not be read.',
      )
    }
  }
  const text = new TextDecoder().decode(bytes)
  return [parseCsv(text)]
}

/** Each AWB's bill and the format it was read as. Throws when no table is a known bill. */
function courierBills(tables: readonly string[][][]): {
  format: CourierBillFormat
  bills: Map<string, BilledCharge>
} {
  if (tables.some((t) => t[0] && isDelhiveryWallet(t[0]))) {
    return { format: 'delhivery_wallet', bills: delhiveryWalletBills(tables) }
  }
  if (tables.some((t) => t[0] && simpleBillColumns(t[0]))) {
    return { format: 'simple', bills: simpleBills(tables) }
  }
  throw new CourierBillUnreadable(
    'This file has no AWB and charge columns. Upload the courier’s wallet export, or a sheet with AWB, Amount and Charged weight columns.',
  )
}

export type CourierBillImportResult = BillApplyResult & {
  format: CourierBillFormat
  /** AWBs the file had a bill for. */
  parcels: number
}

/** Each AWB's bill in an uploaded file (.xlsx or CSV) and the format it was read as. */
export function readCourierBill(bytes: Uint8Array) {
  return courierBills(courierBillTables(bytes))
}

/** Reads the file and records its bills on this store's `provider` shipments. */
export async function importCourierBill(
  tx: StoreTx,
  input: { provider: string; bytes: Uint8Array; now?: Date | undefined },
): Promise<CourierBillImportResult> {
  const { format, bills } = readCourierBill(input.bytes)
  const r = await applyBilledCharges(tx, input.provider, bills, {
    source: 'import',
    now: input.now,
  })
  return { ...r, format, parcels: bills.size }
}
