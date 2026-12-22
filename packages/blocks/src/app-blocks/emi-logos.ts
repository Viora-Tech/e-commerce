/*
 * Bank and lender logos for the EMI widget and its plans sheet, served by the storefront from
 * `apps/storefront/public/emi-logos/` (and the admin's preview from `apps/admin/public/emi-logos/`).
 * Banks are named by Razorpay's bank code. `marks/` holds the square marks the Figma frames use
 * in tiles (EMI · Redesign, 8 Dec 2026); `banks/` the full wordmarks for the other banks. A bank
 * with neither shows its name in a plain tile.
 */

const BASE = '/emi-logos'

/** Banks with a square mark (`marks/<code>.png`, Citi and American Express as SVG). */
const MARKS: Record<string, string> = {
  AMEX: 'AMEX.svg',
  HDFC: 'HDFC.png',
  ICIC: 'ICIC.png',
  SBIN: 'SBIN.png',
  UTIB: 'UTIB.png',
  KKBK: 'KKBK.png',
  INDB: 'INDB.png',
  BARB: 'BARB.png',
  FDRL: 'FDRL.png',
  CITI: 'CITI.svg',
}

/** Banks with a full wordmark (`banks/<code>.svg`). */
const WORDMARKS = new Set([
  'AMEX',
  'AUBL',
  'BARB',
  'CITI',
  'CNRB',
  'FDRL',
  'HDFC',
  'ICIC',
  'IDFB',
  'IDIB',
  'INDB',
  'IOBA',
  'KARB',
  'KKBK',
  'MAHB',
  'PSIB',
  'PUNB',
  'RATN',
  'SBIN',
  'SCBL',
  'SIBL',
  'UBIN',
  'UCBA',
  'UTIB',
  'YESB',
])

/** The four banks the card EMI card shows first, as most shoppers hold their cards. */
export const FEATURED_BANKS = ['HDFC', 'ICIC', 'SBIN', 'UTIB'] as const

/**
 * The order banks are listed in, most-held cards first: HDFC, ICICI, SBI, Axis, Kotak. The rest
 * follow by name; these go last (American Express: fewer shoppers hold one, and Razorpay's
 * alphabetical list put it first).
 */
export const POPULAR_BANKS = [...FEATURED_BANKS, 'KKBK'] as const
export const LAST_BANKS = ['AMEX'] as const

/**
 * A bank's logo by Razorpay code (`HDFC_DC` is HDFC's): the square mark, else the wordmark
 * (`wide`, drawn in a wider tile); null when we have neither.
 */
export function bankLogo(code: string): { src: string; wide: boolean } | null {
  const bank = code.replace(/_DC$/i, '').toUpperCase()
  const mark = MARKS[bank]
  if (mark) return { src: `${BASE}/marks/${mark}`, wide: false }
  if (WORDMARKS.has(bank)) return { src: `${BASE}/banks/${bank}.svg`, wide: true }
  return null
}

/** Lender and gateway marks, square, for the sheet's provider rows. */
export const PROVIDER_LOGOS = {
  razorpay: `${BASE}/razorpay-mark.svg`,
  snapmint: `${BASE}/snapmint-mark.png`,
  cashfree: `${BASE}/cashfree-mark.png`,
  /** Our own neutral "V" tile (no Velocity artwork), 22 Dec 2026. */
  velocity: `${BASE}/velocity-mark.svg`,
} as const
