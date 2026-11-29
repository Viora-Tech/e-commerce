/** SOURCE OF TRUTH: editing one option's values in the Variants card: add, rename, find the
 *  option's place among the matrix options, and the combination a new variant needs. */
import { variantTitle } from '@commerce/core/catalog'
import type { OptionRow, VariantRow } from './form-state'

/** Same value ignoring case and outer spaces: "Red" and " red" are one value. */
export const sameValue = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

/** The values with `value` added at the end; null when it is blank or already there. */
export function addValue(values: string[], value: string): string[] | null {
  const next = value.trim()
  if (!next || values.some((v) => sameValue(v, next))) return null
  return [...values, next]
}

/**
 * The values with `from` renamed to `to`, in place; null when nothing changes or `to` is
 * blank or another value's name. A change of case alone ("red" to "Red") is a rename.
 */
export function renameValue(values: string[], from: string, to: string): string[] | null {
  const next = to.trim()
  if (!next || next === from) return null
  if (values.some((v) => v !== from && sameValue(v, next))) return null
  if (!values.includes(from)) return null
  return values.map((v) => (v === from ? next : v))
}

/**
 * The position of option `optionIndex` in a variant's `optionValues`: options without a value
 * take no part in the matrix, so they are skipped. Null for such an option.
 */
export function matrixIndexOf(options: OptionRow[], optionIndex: number): number | null {
  const option = options[optionIndex]
  if (!option?.values.some((v) => v.trim())) return null
  return options.slice(0, optionIndex).filter((o) => o.values.some((v) => v.trim())).length
}

/** A variant's values with the one at `position` renamed; the same array when it does not match. */
export function renameInVariant(
  optionValues: string[],
  position: number,
  from: string,
  to: string,
): string[] {
  if (optionValues[position] !== from) return optionValues
  return optionValues.map((v, i) => (i === position ? to.trim() : v))
}

/**
 * What adding the combination `picked` (one value per matrix option) means: the options with
 * any new value appended, and whether a row for the combination still has to be added (it was
 * deleted earlier, so rebuilding the matrix would not bring it back). `exists` when a row has it.
 */
export function planAddVariant(
  matrix: OptionRow[],
  variants: VariantRow[],
  picked: string[],
): { exists: boolean; options: OptionRow[]; newValues: boolean; combo: string[] } {
  const combo = matrix.map((o, i) => {
    const typed = (picked[i] ?? '').trim()
    return o.values.find((v) => sameValue(v, typed)) ?? typed
  })
  const exists = variants.some((v) => variantTitle(v.optionValues) === variantTitle(combo))
  let newValues = false
  const options = matrix.map((o, i) => {
    const added = addValue(o.values, combo[i] ?? '')
    if (!added) return o
    newValues = true
    return { ...o, values: added }
  })
  return { exists, options, newValues, combo }
}
