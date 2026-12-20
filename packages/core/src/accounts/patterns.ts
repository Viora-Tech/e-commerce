/** SOURCE OF TRUTH: Indian PIN code and mobile patterns — WHAT: the regexes address and phone fields validate with / WHY: the storefront address form checks them in the browser without zod; the schemas reuse them */
/** Indian address and phone patterns with no zod, for client components. */

/** Indian PIN code: six digits, never starting with 0. */
export const PINCODE_PATTERN = /^[1-9]\d{5}$/
/** Ten digit Indian mobile number, optionally written with +91 or a leading 0. */
export const MOBILE_PATTERN = /^[6-9]\d{9}$/

export const isPincode = (v: string): boolean => PINCODE_PATTERN.test(v.trim())

/** "+91 98765 43210" -> "9876543210"; null when it is not a mobile number. */
export function normaliseMobile(raw: string): string | null {
  const digits = raw.replace(/\D/g, '')
  const local = digits.length === 12 && digits.startsWith('91') ? digits.slice(2) : digits
  const trimmed = local.length === 11 && local.startsWith('0') ? local.slice(1) : local
  return MOBILE_PATTERN.test(trimmed) ? trimmed : null
}

/** The tag on a saved address (Home, Office, Other); the database checks the same list. */
export const ADDRESS_LABELS = ['home', 'office', 'other'] as const
export type AddressLabel = (typeof ADDRESS_LABELS)[number]
