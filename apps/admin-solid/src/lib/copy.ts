import { localize } from '@/lib/copy'
import { type Formatters, formatters } from '@/lib/format'
import { loadHindi } from './hindi'
import { LOCALE_COOKIE, type Locale, parseLocale } from '@/lib/i18n'
import { parseRegion, REGION_COOKIE, type Region } from '@/lib/region'

/**
 * The member's language and region, read once from the same cookies the Next admin uses
 * (`admin_locale`, `admin_region`). Changing either reloads the page there too, so they are
 * plain values here, not signals: no subscription costs on every copy read.
 */
function cookie(name: string): string | undefined {
  const pair = document.cookie
    .split(';')
    .map((p) => p.trim())
    .find((p) => p.startsWith(`${name}=`))
  return pair ? decodeURIComponent(pair.slice(name.length + 1)) : undefined
}

export const locale: Locale = parseLocale(cookie(LOCALE_COOKIE))
export const region: Region = parseRegion(cookie(REGION_COOKIE))

/** Waits for the Hindi overlays (their own chunk) before the first render, Hindi members only. */
export function copyReady(): Promise<void> {
  return locale === 'hi' ? loadHindi() : Promise.resolve()
}

/**
 * `en` (an export of apps/admin/src/data/<feature>.ts) in the member's language: the Hindi
 * overlay merged over it when one is registered. Same files and merge as the Next admin.
 */
export function useCopy<T>(en: T): T {
  return localize(en, locale)
}

const fmt = formatters(locale, region)

/** Money, numbers and dates in the member's language and time format. */
export function useFormat(): Formatters {
  return fmt
}
