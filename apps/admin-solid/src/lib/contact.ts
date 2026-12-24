import { INDIAN_STATE_NAMES } from '../../../../packages/core/src/tax/states'

/**
 * "9982427043" → "+91 99824 27043", as @commerce/phone `formatPhone` prints an Indian mobile.
 * That helper carries libphonenumber-js metadata; the Orders screens only show Indian numbers
 * with it today, so anything else is shown as saved.
 */
export function phoneDisplay(raw: string | null | undefined): string {
  if (!raw) return ''
  const digits = raw.replace(/\D/g, '')
  const local = digits.length === 12 && digits.startsWith('91') ? digits.slice(2) : digits
  return local.length === 10 && /^[6-9]/.test(local) ? `+91 ${local.slice(0, 5)} ${local.slice(5)}` : raw
}

/** "GJ" → "Gujarat"; anything unknown as saved. */
export function stateName(code: string | null | undefined): string {
  return (code && INDIAN_STATE_NAMES[code.toUpperCase()]) || code || ''
}
