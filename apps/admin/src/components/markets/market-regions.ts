import { COUNTRY_CODES } from '@commerce/core/markets'

/**
 * Countries a merchant usually sells to together, one click each in the country picker (audit
 * #115; owner's groups, 1 Dec 2026). Europe is the EU, the EEA and Switzerland, the Balkans and
 * the small states, without the United Kingdom, which is its own group. Codes the store cannot
 * sell to (not in COUNTRY_CODES) drop out in `regionCountries`.
 */
export const MARKET_REGIONS = {
  gulf: ['AE', 'SA', 'QA', 'KW', 'BH', 'OM'],
  northAmerica: ['US', 'CA', 'MX'],
  southAmerica: ['AR', 'BO', 'BR', 'CL', 'CO', 'EC', 'GY', 'PY', 'PE', 'SR', 'UY', 'VE'],
  europe: [
    'AT',
    'BE',
    'BG',
    'HR',
    'CY',
    'CZ',
    'DK',
    'EE',
    'FI',
    'FR',
    'DE',
    'GR',
    'HU',
    'IE',
    'IT',
    'LV',
    'LT',
    'LU',
    'MT',
    'NL',
    'PL',
    'PT',
    'RO',
    'SK',
    'SI',
    'ES',
    'SE',
    // EEA and EFTA
    'IS',
    'LI',
    'NO',
    'CH',
    // The rest of Europe
    'AD',
    'AL',
    'BA',
    'ME',
    'MK',
    'RS',
    'XK',
    'MD',
    'MC',
    'SM',
    'VA',
    'GI',
    'FO',
  ],
  uk: ['GB'],
  southeastAsia: ['SG', 'MY', 'TH', 'ID', 'PH', 'VN', 'BN', 'KH', 'LA', 'MM', 'TL'],
  eastAsia: ['JP', 'KR', 'TW', 'HK', 'CN', 'MO'],
  oceania: ['AU', 'NZ'],
} as const

export type MarketRegion = keyof typeof MARKET_REGIONS

const SELLABLE = new Set<string>(COUNTRY_CODES)

/** A region's countries the store can sell to. */
export function regionCountries(region: MarketRegion): string[] {
  return MARKET_REGIONS[region].filter((c) => SELLABLE.has(c))
}
