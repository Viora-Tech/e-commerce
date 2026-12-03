/**
 * SOURCE OF TRUTH: which dates an issued (or cancelled) tax invoice may move to
 * WHAT:  `invoiceDateRange` and `invoiceDateProblem` (pure: the series-order rule),
 *        `invoiceDateWindow` (reads the numbers either side from the
 *        database), and `dateFromDay` (a picked day as the instant stored).
 * WHY:   Numbers in a series run in date order (Rule 46(b), and `issueDrafts` refuses a date
 *        before the last issued one). A number in the middle of a series can therefore only move
 *        between its neighbours' dates: never before the number below it, never after the number
 *        above it, never into the future and never out of its financial year (the number belongs
 *        to that year). Cancelled numbers count as neighbours, as in `latestIssuedDate`.
 *        Owner, 3 Dec 2026, after 12 invoices were issued with the wrong date.
 * WHERE: "Edit invoice" (`editInvoice`, edit-invoice.ts) and "Restore invoice"
 *        (`restoreInvoice`, restore-invoice.ts); the admin's date pickers read the same window.
 */
import { dayKey, dayStart } from '@commerce/dates'
import type { StoreTx } from '@commerce/db'
import { and, asc, desc, eq, gt, inArray, isNotNull, lt } from 'drizzle-orm'
import type { InvoiceRow } from './issue'
import { sameRegistration } from './registration'
import { invoice } from './schema'

/** The same slack `issueDrafts` gives a date "now" against the server clock. */
const FUTURE_SLACK_MS = 60_000
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/

/** The number either side of an invoice in its series, and its date. */
export type DateNeighbour = { number: string | null; at: Date }

/** The days (IST, `YYYY-MM-DD`, both inclusive) an invoice may be dated, and why. */
export type InvoiceDateRange = {
  from: string
  to: string
  /** The nearest lower number in the series (issued or cancelled); null for the first. */
  before: DateNeighbour | null
  /** The nearest higher number; null for the last. */
  after: DateNeighbour | null
  /** The financial year the number belongs to (2026 for 2026-27). */
  fyStartYear: number
}

export type InvoiceDateProblem =
  | 'invalid'
  | 'future'
  | 'other_year'
  | 'before_previous'
  | 'after_next'

const fyFirstDay = (fy: number) => `${fy}-04-01`
const fyLastDay = (fy: number) => `${fy + 1}-03-31`
const maxDay = (a: string, b: string) => (a > b ? a : b)
const minDay = (a: string, b: string) => (a < b ? a : b)

/**
 * The window a number may be dated in: from the later of its lower neighbour's day and the
 * start of its financial year, to the earliest of its higher neighbour's day, the end of that
 * year and today. Same-day neighbours are fine (GST dates are days). `from` after `to` means
 * there is no day left (the neighbours are out of order already).
 */
export function invoiceDateRange(input: {
  before: DateNeighbour | null
  after: DateNeighbour | null
  fyStartYear: number
  now: Date
}): InvoiceDateRange {
  const today = dayKey(new Date(input.now.getTime() + FUTURE_SLACK_MS))
  let from = fyFirstDay(input.fyStartYear)
  if (input.before) from = maxDay(from, dayKey(input.before.at))
  let to = minDay(fyLastDay(input.fyStartYear), today)
  if (input.after) to = minDay(to, dayKey(input.after.at))
  return {
    from,
    to,
    before: input.before,
    after: input.after,
    fyStartYear: input.fyStartYear,
  }
}

/** Why `day` is not allowed in `range`, or null when it is. */
export function invoiceDateProblem(
  range: InvoiceDateRange,
  day: string,
  now: Date,
): InvoiceDateProblem | null {
  if (!DAY_RE.test(day) || Number.isNaN(Date.parse(`${day}T00:00:00Z`))) return 'invalid'
  if (day > dayKey(new Date(now.getTime() + FUTURE_SLACK_MS))) return 'future'
  if (day < fyFirstDay(range.fyStartYear) || day > fyLastDay(range.fyStartYear)) {
    return 'other_year'
  }
  if (range.before && day < dayKey(range.before.at)) return 'before_previous'
  if (range.after && day > dayKey(range.after.at)) return 'after_next'
  return null
}

/** `2026-12-03` → `3 Dec 2026`, as notes and messages name a day. */
export const invoiceDayLabel = (day: string) => {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number]
  const month = new Date(Date.UTC(y, m - 1, d)).toLocaleString('en-IN', {
    month: 'short',
    timeZone: 'UTC',
  })
  return `${d} ${month} ${y}`
}

/** The refusal, in the words the admin shows. */
export function invoiceDateMessage(problem: InvoiceDateProblem, range: InvoiceDateRange): string {
  const fy = `${range.fyStartYear}-${String((range.fyStartYear + 1) % 100).padStart(2, '0')}`
  switch (problem) {
    case 'invalid':
      return 'Pick a valid date'
    case 'future':
      return 'An invoice cannot be dated in the future'
    case 'other_year':
      return `This number belongs to financial year ${fy}; pick a date in that year`
    case 'before_previous':
      return `The invoice before this number (${range.before?.number ?? ''}) is dated ${invoiceDayLabel(dayKey(range.before?.at ?? new Date()))}; numbers must stay in date order`
    case 'after_next':
      return `The invoice after this number (${range.after?.number ?? ''}) is dated ${invoiceDayLabel(dayKey(range.after?.at ?? new Date()))}; numbers must stay in date order`
  }
}

/**
 * The instant stored for a picked day: now when it is today (as the issue panel does),
 * otherwise noon IST, so the day reads the same in every report.
 */
export function dateFromDay(day: string, now: Date): Date {
  if (day === dayKey(now)) return now
  return new Date(dayStart(day).getTime() + 12 * 3_600_000)
}

type SeriesRow = Pick<InvoiceRow, 'id' | 'gstRegistrationId' | 'seriesId' | 'fyStartYear' | 'seq'>

/**
 * The nearest lower and higher numbers in the same GSTIN, series and financial year, issued
 * or cancelled (drafts have no number). Null for a document outside a series.
 */
async function seriesNeighbours(
  tx: StoreTx,
  row: SeriesRow,
): Promise<{ before: DateNeighbour | null; after: DateNeighbour | null } | null> {
  if (!row.seriesId || row.seq === null || row.fyStartYear === null) return null
  const same = and(
    sameRegistration(invoice.gstRegistrationId, row.gstRegistrationId),
    eq(invoice.seriesId, row.seriesId),
    eq(invoice.fyStartYear, row.fyStartYear),
    inArray(invoice.status, ['issued', 'cancelled']),
    isNotNull(invoice.seq),
  )
  const cols = {
    number: invoice.number,
    invoiceDate: invoice.invoiceDate,
    issuedAt: invoice.issuedAt,
  }
  const [lower] = await tx
    .select(cols)
    .from(invoice)
    .where(and(same, lt(invoice.seq, row.seq)))
    .orderBy(desc(invoice.seq))
    .limit(1)
  const [higher] = await tx
    .select(cols)
    .from(invoice)
    .where(and(same, gt(invoice.seq, row.seq)))
    .orderBy(asc(invoice.seq))
    .limit(1)
  const of = (r: typeof lower) => (r ? { number: r.number, at: r.invoiceDate ?? r.issuedAt } : null)
  return { before: of(lower), after: of(higher) }
}

/** The days this invoice may be dated now; null for a document without a series number. */
export async function invoiceDateWindow(
  tx: StoreTx,
  row: SeriesRow,
  now = new Date(),
): Promise<InvoiceDateRange | null> {
  const around = await seriesNeighbours(tx, row)
  if (!around || row.fyStartYear === null) return null
  return invoiceDateRange({ ...around, fyStartYear: row.fyStartYear, now })
}
