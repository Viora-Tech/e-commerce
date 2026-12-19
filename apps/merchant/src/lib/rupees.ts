import { parseRupees } from '@commerce/money'
import { money } from './format'

/** The most a price may be, as the server's own limit (₹1 crore). */
const MAX_PAISE = 1_000_000_000

/** 449900 -> "4499", 49950 -> "499.50", null -> "": a price as it is typed. */
export function rupeesText(paise: number | null): string {
  if (paise === null) return ''
  return paise % 100 === 0 ? String(paise / 100) : (paise / 100).toFixed(2)
}

/** Typed rupees to paise: null when left empty, `undefined` when it is not an amount. */
export function typedPaise(text: string): number | null | undefined {
  const clean = text.replace(/[,\s]/g, '')
  if (clean === '') return null
  const paise = parseRupees(clean)
  return paise === null || paise > MAX_PAISE ? undefined : paise
}

/** "4499" -> "4,499" while the field is not being typed in; anything odd stays as typed. */
export function groupedRupees(text: string): string {
  const paise = typedPaise(text)
  return paise ? money(paise).replace(/^₹/, '') : text
}
