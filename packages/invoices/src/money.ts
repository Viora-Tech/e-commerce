/**
 * Money on documents. Amounts are integer paise everywhere; formatting is the
 * only place they become rupees. Adapted from invoicely's `formatCurrencyText`
 * (MIT), narrowed to INR with the Indian digit grouping (1,23,456.00).
 */
import {
  CURRENCIES,
  type Currency,
  formatMoney,
  formatNumber,
  fromMinor,
  minorDigits,
} from '@commerce/money'

/** "₹1,23,456.78"; negative amounts keep the sign in front of the symbol. */
export function formatRupees(paise: number): string {
  return formatMoney(paise, 'INR', { showZeroDecimals: true })
}

/** "1,23,456.78" for table cells where the column header carries the currency. */
export function formatAmount(paise: number): string {
  return formatNumber(paise / 100, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

/** "1,234.56" (¥: "1,235", dinars: "1.234") in a currency's own decimals, for table cells. */
export function formatCurrencyAmount(minor: number, currency: Currency): string {
  const digits = minorDigits(currency)
  return formatNumber(fromMinor(minor, currency), {
    locale: 'en-US',
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })
}

/** Signs the invoice fonts draw; `customer-currency.test.ts` checks them against the font files. */
const PRINTED_SIGN = /[£€$¥]$/

/**
 * "£122.99", "A$45.00", "AED 120.00": a foreign amount on a document. Each dollar carries its
 * country (an invoice must not leave open which dollar), and a currency whose sign the fonts
 * lack (taka, dirham) or that shares its sign (Rs) prints its ISO code.
 */
export function formatCurrency(minor: number, currency: Currency): string {
  const { symbol, code } = CURRENCIES[currency]
  const lead = PRINTED_SIGN.test(symbol) ? symbol : `${code}\u00a0`
  return `${minor < 0 ? '-' : ''}${lead}${formatCurrencyAmount(Math.abs(minor), currency)}`
}

/** "18%" or "2.5%". */
export function formatRate(percent: number): string {
  return `${Number.isInteger(percent) ? percent : percent.toFixed(1)}%`
}
