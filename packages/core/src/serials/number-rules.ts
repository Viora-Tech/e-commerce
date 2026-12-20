/** SOURCE OF TRUTH: cleanPrefix, prefixProblem, suggestPrefix, makeNumber — WHAT: how our own serial numbers are written ("VEIL-00001") and which prefixes are allowed / WHY: the dialog and the API must agree before a number is made, so this has no database import (part of `@commerce/core/serials`) */

/** Letters of a prefix: longer ones do not fit a usual sticker. */
export const SERIAL_PREFIX_MAX = 12

/** Numbers one press can make, as many as one "Add serials" call takes. */
export const SERIAL_NUMBERS_MAX = 1000

/** "VEIL-00001": short enough for a small sticker, and room for 99,999 before it grows. */
const DIGITS = 5

/** The prefix as it is kept: upper case, without spaces. */
export const cleanPrefix = (raw: string): string => raw.replace(/\s+/g, '').toUpperCase()

/** Why a prefix cannot be used; null when it can. */
export function prefixProblem(raw: string): 'empty' | 'letters' | 'long' | null {
  const prefix = cleanPrefix(raw)
  if (prefix === '') return 'empty'
  if (!/^[A-Z0-9][A-Z0-9-]*$/.test(prefix)) return 'letters'
  return prefix.length > SERIAL_PREFIX_MAX ? 'long' : null
}

export const makeNumber = (prefix: string, n: number): string =>
  `${prefix}${String(n).padStart(DIGITS, '0')}`

/** The first part of a SKU or a name that can start a number, with its dash: at most 9 in all. */
function firstPart(text: string | null): string | null {
  const part = (text ?? '')
    .toUpperCase()
    .split(/[^A-Z0-9]+/)
    .find((p) => p.length >= 2)
  return part ? `${part.slice(0, 8)}-` : null
}

/** "VEIL-" for the SKU VEIL-BLK; the product's name when the SKU gives nothing. */
export const suggestPrefix = (p: { sku: string | null; title: string }): string =>
  firstPart(p.sku) ?? firstPart(p.title) ?? 'SN-'
