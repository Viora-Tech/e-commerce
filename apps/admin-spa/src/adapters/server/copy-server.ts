/** `@/lib/copy-server` for the SPA: the member's language and region from the browser's cookies. */
import { localize } from '@/lib/copy'
import { loadHindi } from '@/lib/hindi'
import { LOCALE_COOKIE, type Locale, parseLocale } from '@/lib/i18n'
import { parseRegion, REGION_COOKIE, type Region } from '@/lib/region'
import { cookies } from './next-headers'

export async function getLocale(): Promise<Locale> {
  const locale = parseLocale(cookies().get(LOCALE_COOKIE)?.value)
  if (locale === 'hi') await loadHindi()
  return locale
}

export async function getRegion(): Promise<Region> {
  return parseRegion(cookies().get(REGION_COOKIE)?.value)
}

export async function getCopy<T>(en: T): Promise<T> {
  return localize(en, await getLocale())
}
