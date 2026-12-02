/** SOURCE OF TRUTH: delhiveryWalletBills
 * WHAT:  turns Delhivery's wallet export (One panel › Billing › Wallet transactions, .xlsx with
 *        sheets Deductions / Refunds / AWB Deductions / AWB Refunds) into one bill per AWB:
 *        freight net of refunds, Protect insurance, the weight it charged, zone, mode, when.
 * WHY:   Delhivery's B2C API has no billed-charge or charged-weight call, yet it re-weighs
 *        parcels after pickup and re-charges the wallet (36079910015466: booked 1.47 kg, charged
 *        4.06 kg, +₹507 on 2 Dec 2026). The export is the only place that shows it.
 * WHERE: courier-bill/import.ts.
 *
 * The export, as read from a real one (Nov 2026): columns "Date & Time" (IST, text), "Miles"
 * (₹, text), "AWB", "Txn ID", "Type" (debit / credit), "Description" (JSON). A freight row's
 * JSON has `st` (Delhivery's status when it charged: Manifested, In Transit, Delivered, RTO,
 * DTO, Not Picked, LOST), `cgm` (chargeable grams), `md` (E express / S surface) and `zn`
 * (zone). A Protect row is `{"notes": "Protect VAS Deduction", ...}`. A claim payout
 * (`{"notes": "Claim settled - CMS"}`) is not freight and is left out. Account-wide services
 * (NDR WhatsApp, RTO predictor) carry an id instead of an AWB and match no parcel.
 *
 * Pattern per AWB: a "Manifested" debit at booking; after the re-weigh, a refund of that amount
 * and a new debit at the re-weighed amount (same second); "Not Picked" refunds a cancelled one.
 * An export that starts after the booking debit sees the refund first: that refund stands for
 * the debit before the window, so the net stays the parcel's real charge.
 */
import type { BilledCharge, BilledChargeEntry } from '@commerce/shipping'

type WalletRow = {
  at: Date
  paise: number
  awb: string
  txn: string
  credit: boolean
  kind: 'freight' | 'insurance'
  status?: string | undefined
  grams?: number | undefined
  zone?: string | undefined
  mode?: string | undefined
}

const HEADERS = ['date & time', 'miles', 'awb', 'txn id', 'type', 'description'] as const

/** True when a sheet's header row is Delhivery's wallet export. */
export function isDelhiveryWallet(header: readonly string[]): boolean {
  const names = header.map((h) => h.trim().toLowerCase())
  return HEADERS.every((h) => names.includes(h))
}

/** "2026-12-02 14:25:11" in IST. */
function istDate(text: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/.exec(text.trim())
  if (!m) return null
  const d = new Date(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6] ?? '00'}+05:30`)
  return Number.isNaN(d.getTime()) ? null : d
}

function parseJson(text: string): Record<string, unknown> {
  try {
    const v = JSON.parse(text) as unknown
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined)

/** One export row, or null for a row that is no parcel's freight or insurance. */
function walletRow(cells: readonly string[], col: (name: string) => number): WalletRow | null {
  const cell = (name: string) => (cells[col(name)] ?? '').trim()
  const awb = cell('awb')
  const at = istDate(cell('date & time'))
  const amount = Number(cell('miles').replace(/[₹,\s]/g, ''))
  const type = cell('type').toLowerCase()
  if (!/^\d{6,}$/.test(awb) || !at || !Number.isFinite(amount) || amount <= 0) return null
  if (type !== 'debit' && type !== 'credit') return null
  const json = parseJson(cell('description'))
  const notes = str(json.notes)?.toLowerCase() ?? ''
  const base = {
    at,
    paise: Math.round(amount * 100),
    awb,
    txn: cell('txn id'),
    credit: type === 'credit',
  }
  if (notes.includes('protect')) return { ...base, kind: 'insurance' }
  const status = str(json.st)
  if (!status) return null // a claim payout, or a row this reader does not know
  const grams = Number(json.cgm)
  return {
    ...base,
    kind: 'freight',
    status,
    ...(Number.isFinite(grams) && grams > 0 ? { grams: Math.round(grams) } : {}),
    ...(str(json.zn) ? { zone: str(json.zn) } : {}),
    ...(str(json.md) ? { mode: str(json.md) } : {}),
  }
}

/** Oldest first; at the same second a refund before the charge it makes room for. */
const byTime = (a: WalletRow, b: WalletRow) =>
  a.at.getTime() - b.at.getTime() || Number(b.credit) - Number(a.credit)

/** One AWB's rows as its bill. */
function billOf(rows: WalletRow[]): BilledCharge {
  rows.sort(byTime)
  const freight = rows.filter((r) => r.kind === 'freight')
  const insurance = rows.filter((r) => r.kind === 'insurance')
  const net = (list: WalletRow[]) => list.reduce((s, r) => s + (r.credit ? -r.paise : r.paise), 0)
  // A refund first stands for the booking debit made before the export's window.
  const before = freight[0]?.credit ? freight[0].paise : 0
  const firstDebit = freight.find((r) => !r.credit)
  const lastDebit = [...freight].reverse().find((r) => !r.credit)
  const latest = freight.at(-1) ?? insurance.at(-1)
  const entries: BilledChargeEntry[] = rows.map((r) => ({
    at: r.at.toISOString(),
    paise: r.credit ? -r.paise : r.paise,
    kind: r.kind,
    ...(r.status ? { status: r.status } : {}),
    ...(r.grams ? { weightGrams: r.grams } : {}),
    ...(r.txn ? { ref: r.txn } : {}),
  }))
  return {
    freightPaise: freight.length ? Math.max(0, before + net(freight)) : null,
    insurancePaise: insurance.length ? Math.max(0, net(insurance)) : null,
    initialPaise: before || firstDebit?.paise || null,
    chargedWeightGrams: lastDebit?.grams ?? null,
    zone: lastDebit?.zone ?? null,
    mode: lastDebit?.mode ?? null,
    at: (lastDebit ?? latest)?.at ?? null,
    entries,
  }
}

/**
 * Bills per AWB from the export's sheets (header row first). Rows repeated across sheets
 * (Deductions and AWB Deductions hold the same) count once, by their Txn ID.
 */
export function delhiveryWalletBills(tables: readonly string[][][]): Map<string, BilledCharge> {
  const seen = new Set<string>()
  const byAwb = new Map<string, WalletRow[]>()
  for (const table of tables) {
    const [header, ...rows] = table
    if (!header || !isDelhiveryWallet(header)) continue
    const names = header.map((h) => h.trim().toLowerCase())
    const col = (name: string) => names.indexOf(name)
    for (const cells of rows) {
      const row = walletRow(cells, col)
      if (!row) continue
      const key = row.txn || `${row.awb}|${row.at.getTime()}|${row.paise}|${row.credit}|${row.kind}`
      if (seen.has(key)) continue
      seen.add(key)
      byAwb.set(row.awb, [...(byAwb.get(row.awb) ?? []), row])
    }
  }
  return new Map([...byAwb].map(([awb, rows]) => [awb, billOf(rows)]))
}
