import { parseCsv } from '@commerce/core/catalog'
import { cleanSerial } from '@commerce/core/serials'

export type SerialCsvRow = { sku: string; serial: string }

type SerialCsv =
  | { ok: true; rows: SerialCsvRow[]; incomplete: number; shortened: number }
  | { ok: false; reason: 'columns' | 'rows' | 'shortened' }

const SKU_HEADS = ['sku']
const SERIAL_HEADS = ['serial', 'serial number', 'serial no', 'serial_number']

/** "8.90605E+12": a spreadsheet shortened a long number when it saved the file, so digits are lost. */
const isShortened = (serial: string): boolean => /^\d([.,]\d+)?e\+\d+$/i.test(serial)

/** A serials file: a sku and a serial column in any order (our own export reads back too). */
export function readSerialCsv(text: string): SerialCsv {
  const [head, ...body] = parseCsv(text)
  const names = (head ?? []).map((h) => h.trim().toLowerCase())
  const sku = names.findIndex((n) => SKU_HEADS.includes(n))
  const serial = names.findIndex((n) => SERIAL_HEADS.includes(n))
  if (sku < 0 || serial < 0) return { ok: false, reason: 'columns' }
  const all = body.map((r) => ({
    sku: (r[sku] ?? '').trim(),
    serial: cleanSerial(r[serial] ?? ''),
  }))
  const complete = all.filter((r) => r.sku && r.serial)
  if (complete.length === 0) return { ok: false, reason: 'rows' }
  const rows = complete.filter((r) => !isShortened(r.serial))
  if (rows.length === 0) return { ok: false, reason: 'shortened' }
  return {
    ok: true,
    rows,
    incomplete: all.length - complete.length,
    shortened: complete.length - rows.length,
  }
}
