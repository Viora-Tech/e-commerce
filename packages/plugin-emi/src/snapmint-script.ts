import type { SnapmintPlanTerms } from './snapmint-plans'

/*
 * Reading the merchant's Snapmint plans. Snapmint has no public plans API; its product-page
 * widget is one script per merchant, served at `SNAPMINT_MERCHANT_SCRIPT` (the same script any
 * Snapmint merchant's product page loads; the merchant id in its URL is public). The script
 * carries the merchant's plans as
 *   plans: JSON.parse('[{"tenure":"3","dpPercent":"25","minAmount":"199","maxAmount":"100000","emiPercent":"25"}]')
 * with the quotes backslash-escaped. The storefront server fetches it (never the shopper's
 * browser: we do not run Snapmint's widget, which draws its own buttons into the page) and
 * this reads the plans out. Anything it cannot read gives null, and the product page then
 * shows Snapmint with an estimate from common tenures instead.
 */

/** Snapmint's merchant widget script for a merchant id. */
export function snapmintMerchantScriptUrl(merchantId: string): string {
  return `https://checkout-merchant.snapmint.com/js/v1/${encodeURIComponent(merchantId)}`
}

/** A Snapmint merchant id as Snapmint issues them (digits; letters allowed to be safe). */
export function isSnapmintMerchantId(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(value)
}

const PLANS = /plans\s*:\s*JSON\.parse\(\s*'((?:[^'\\]|\\.)*)'\s*\)/

const num = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN
  return Number.isFinite(n) ? n : null
}

/** One plan entry, or null when any number is missing or out of range. */
function termsOf(raw: unknown): SnapmintPlanTerms | null {
  if (!raw || typeof raw !== 'object') return null
  const o = raw as Record<string, unknown>
  const months = num(o.tenure)
  const dp = num(o.dpPercent)
  const emi = num(o.emiPercent)
  const min = num(o.minAmount) ?? 0
  const max = num(o.maxAmount)
  if (months === null || !Number.isInteger(months) || months < 1 || months > 60) return null
  if (dp === null || dp < 0 || dp >= 100) return null
  if (emi === null || emi <= 0 || emi > 100) return null
  if (max === null || min < 0 || max < min) return null
  return {
    months,
    downPaymentPercent: dp,
    instalmentPercent: emi,
    minRupees: min,
    maxRupees: max,
  }
}

/** The merchant's plans from Snapmint's merchant script; null when there are none to read. */
export function parseSnapmintPlanTerms(script: string): SnapmintPlanTerms[] | null {
  const match = PLANS.exec(script)
  if (!match?.[1]) return null
  let list: unknown
  try {
    // The JS string literal's escapes (`\"`, `\\`) undone, then the JSON inside it.
    list = JSON.parse(match[1].replace(/\\(.)/g, '$1'))
  } catch {
    return null
  }
  if (!Array.isArray(list)) return null
  const terms = list.map(termsOf).filter((t): t is SnapmintPlanTerms => t !== null)
  return terms.length > 0 ? terms : null
}
