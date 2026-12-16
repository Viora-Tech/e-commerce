import 'server-only'
import { toMenuLinks } from '@commerce/blocks'
import type { BlocksConfigOptions } from '@commerce/blocks/puck'
import { liquidLocalization } from '@commerce/core'
import { toNavLinks } from '@commerce/core/navigation'
import { headers } from 'next/headers'
import { privacyContent } from '@/data/privacy'
import { COOKIE_SETTINGS_HASH } from './cookie-settings'
import { liquidMarketFor } from './liquid-market'
import { layoutData } from './store-layout'

/**
 * What the blocks around every page (header, footer, announcement bar) read from the store: its
 * menus, its policy pages and the countries it sells to.
 */
export function chromeLoaders(
  storeId: string,
): Pick<BlocksConfigOptions, 'loadMenu' | 'loadPolicies' | 'loadMarkets'> {
  return {
    // The Blocks theme's Menu block: one store menu's links, with their sub-menus.
    loadMenu: async (handle) => {
      const menu = (await layoutData(storeId)).menus.find((m) => m.handle === handle)
      if (!menu) return null
      return { title: menu.title, links: toMenuLinks(toNavLinks(menu.items)) }
    },
    // A Menu block that lists the store's policies, with the link that reopens the cookie choice.
    loadPolicies: async () => ({
      title: '',
      links: [
        ...(await layoutData(storeId)).policies.map((p) => ({ label: p.title, href: p.href })),
        { label: privacyContent.cookieSettings, href: COOKIE_SETTINGS_HASH },
      ],
    }),
    // The kit's Country picker: the countries an imported theme's selector lists, same wording.
    loadMarkets: async () => {
      const { market } = liquidMarketFor(await headers())
      if (!market) return null
      const { available_countries } = liquidLocalization(market, 'INR').localization
      return {
        current: market.country,
        countries: available_countries.map((c) => ({
          code: c.iso_code,
          label: `${c.name} (${c.currency.iso_code} ${c.currency.symbol})`,
        })),
      }
    },
  }
}
