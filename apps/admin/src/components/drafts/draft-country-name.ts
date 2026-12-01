import { useLocale } from '@/hooks/use-copy'
import { INTL_LOCALE } from '@/lib/i18n'

/** One `Intl.DisplayNames` per language tag, made on first use. */
const regionNames = new Map<string, Intl.DisplayNames>()

/** `US` → "United States" in the language tag given (the code itself when unknown). */
export function countryNameIn(code: string, tag: string): string {
  let names = regionNames.get(tag)
  if (!names) {
    names = new Intl.DisplayNames([tag], { type: 'region' })
    regionNames.set(tag, names)
  }
  try {
    return names.of(code) ?? code
  } catch {
    return code
  }
}

/** Country names in the admin's language: `useCountryName()('US')` → "United States". */
export function useCountryName(): (code: string) => string {
  const locale = useLocale()
  return (code: string) => countryNameIn(code, INTL_LOCALE[locale])
}
