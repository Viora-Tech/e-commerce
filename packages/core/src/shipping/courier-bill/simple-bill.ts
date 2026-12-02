/** SOURCE OF TRUTH: simpleBills
 * WHAT:  reads a plain billing sheet, one row per parcel: the AWB, what the courier charged in
 *        all, and optionally the weight it charged and when. Column names are matched loosely
 *        ("AWB" / "Waybill" / "Tracking number", "Charged weight (kg)" / "... (g)", "Amount" /
 *        "Total charge" / "Freight").
 * WHY:   every courier and aggregator bills in its own panel; a merchant can copy any of them
 *        into these columns, so couriers without an API for it (and without a parser of their
 *        own export yet) still reach profit and Weight disputes.
 * WHERE: courier-bill/import.ts.
 */
import type { BilledCharge } from '@commerce/shipping'

type Columns = { awb: number; amount: number; weight: number; weightInGrams: boolean; date: number }

const find = (names: readonly string[], test: RegExp) => names.findIndex((n) => test.test(n))

/** The columns of a simple bill, or null when the header has no AWB or no amount. */
export function simpleBillColumns(header: readonly string[]): Columns | null {
  const names = header.map((h) => h.trim().toLowerCase())
  const awb = find(names, /^(awb|awb no\.?|awb number|waybill|tracking( number| no\.?| id)?)$/)
  const amount = find(
    names,
    /(total|billed|freight|shipping).*(charge|amount)|^(amount|charge|charges)\b/,
  )
  if (awb < 0 || amount < 0) return null
  const weight = find(names, /(charged|chargeable|billed).*weight/)
  const weightName = weight >= 0 ? (names[weight] ?? '') : ''
  return {
    awb,
    amount,
    weight,
    weightInGrams: /\(g\)|\bgrams?\b|\bgm\b/.test(weightName),
    date: find(names, /^(date|charged on|billed on|date & time)$/),
  }
}

const number = (text: string | undefined) => {
  const n = Number((text ?? '').replace(/[₹,\s]|rs\.?|inr/gi, ''))
  return Number.isFinite(n) ? n : Number.NaN
}

/** A date cell: ISO or "YYYY-MM-DD HH:MM" (read as IST); null when unreadable. */
function dateOf(text: string | undefined): Date | null {
  const t = (text ?? '').trim()
  if (!t) return null
  const plain = /^(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}:\d{2}(?::\d{2})?))?$/.exec(t)
  const d = plain ? new Date(`${plain[1]}T${plain[2] ?? '00:00'}+05:30`) : new Date(t)
  return Number.isNaN(d.getTime()) ? null : d
}

/** Bills per AWB from the first table whose header is a simple bill; a later row wins. */
export function simpleBills(tables: readonly string[][][]): Map<string, BilledCharge> {
  const out = new Map<string, BilledCharge>()
  for (const table of tables) {
    const [header, ...rows] = table
    const cols = header ? simpleBillColumns(header) : null
    if (!cols) continue
    for (const cells of rows) {
      const awb = (cells[cols.awb] ?? '').trim()
      const rupees = number(cells[cols.amount])
      if (!awb || !Number.isFinite(rupees) || rupees < 0) continue
      const w = cols.weight >= 0 ? number(cells[cols.weight]) : Number.NaN
      const grams =
        Number.isFinite(w) && w > 0 ? Math.round(cols.weightInGrams ? w : w * 1000) : null
      out.set(awb, {
        freightPaise: Math.round(rupees * 100),
        chargedWeightGrams: grams,
        at: cols.date >= 0 ? dateOf(cells[cols.date]) : null,
      })
    }
    return out
  }
  return out
}
