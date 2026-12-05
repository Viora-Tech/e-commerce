/**
 * The words the market pop-up ("Shopping from the United States?") builds from codes: the
 * country's flag, its name and the currency's symbol, in the page's language. Browser-safe and
 * pure; the plain-HTML module (`plain-html/banner-modules.ts`) does the same in plain JS.
 */

import { marketSuggestionContentHi } from '@/data/hi/markets'
import { marketSuggestionContent } from '@/data/markets'

const COUNTRY = /^[A-Z]{2}$/

/** 🇺🇸 for `US`: the two regional indicator letters; empty for anything that is not a code. */
export function flagEmoji(country: string): string {
  const code = country.trim().toUpperCase()
  if (!COUNTRY.test(code)) return ''
  return String.fromCodePoint(...[...code].map((ch) => 0x1f1e6 + ch.charCodeAt(0) - 65))
}

/** "United States" for `US` in `language`; the code itself when the browser cannot name it. */
export function regionName(country: string, language: string): string {
  for (const locale of [language, 'en']) {
    try {
      const name = new Intl.DisplayNames([locale], { type: 'region' }).of(country)
      if (name) return name
    } catch {
      // An unknown language tag or region: try English, then the code.
    }
  }
  return country
}

/** "$" for USD, "₹" for INR (narrow symbol); the code itself when there is none. */
export function currencySymbol(currency: string, language: string): string {
  for (const locale of [language, 'en']) {
    try {
      const part = new Intl.NumberFormat(locale, {
        style: 'currency',
        currency,
        currencyDisplay: 'narrowSymbol',
      })
        .formatToParts(0)
        .find((p) => p.type === 'currency')
      if (part?.value) return part.value
    } catch {
      // An unknown language tag or currency: try English, then the code.
    }
  }
  return currency
}

/** The pop-up's words in `language`: Hindi over English, key by key; English otherwise. */
export const marketSuggestionCopy = (language: string): typeof marketSuggestionContent =>
  language === 'hi'
    ? { ...marketSuggestionContent, ...marketSuggestionContentHi }
    : marketSuggestionContent
