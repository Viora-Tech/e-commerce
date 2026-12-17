import type { WarrantyUnit } from '@commerce/core/returns'

type Words = Record<WarrantyUnit, (n: number) => string>

/** "12 months", or the words for no warranty. */
export const warrantyTermText = (
  term: { length: number | null; unit: WarrantyUnit | null } | null,
  words: Words,
  none: string,
): string => (term?.length && term.unit ? words[term.unit](term.length) : none)
