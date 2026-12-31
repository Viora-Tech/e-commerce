/** SOURCE OF TRUTH: cartDrawerTheme — WHAT: the live theme's colours for the Cart drawer: an imported Liquid theme's own settings, else our theme's, with the merchant's own drawer colours (Settings) on top / WHY: the admin editor's preview and an imported theme's storefront paint the drawer in the store's colours; our themes' storefront reads its CSS variables instead, unless the merchant set the drawer's own colours */
import type { DrawerTheme } from '@commerce/blocks/cart-upsell'
import type { StoreTx } from '@commerce/db'
import { liveThemeSettings } from '../theme/library'
import { mainThemeId } from '../theme/templates'
import { loadThemeBundle } from '../theme-import/bundle-store'
import { cartUpsellSettings } from './app-settings'
import { drawerColoursActive, withDrawerColours } from './drawer-colours'
import { drawerThemeFromLiquid, drawerThemeFromTheme, setsPageColourVars } from './theme-colours'

export type CartDrawerThemeLook = {
  /** The colours the drawer paints with: the theme's, with the merchant's own on top. */
  theme: DrawerTheme
  /** The theme's colours alone (what "Use theme colours" shows and Reset puts back). */
  base: DrawerTheme
  /** The live theme is an imported Liquid one. */
  liquid: boolean
  /** The merchant's own colours replace some of the theme's ("Use theme colours" is off). */
  custom: boolean
  /**
   * The imported theme declares our colour variables on the page (and switches them in dark
   * mode), and the merchant kept the theme's colours: the storefront drawer reads the page's.
   */
  pageVars: boolean
}

/** The live theme's drawer colours, and whether that theme is an imported Liquid one. */
export async function cartDrawerTheme(tx: StoreTx, storeId: string): Promise<CartDrawerThemeLook> {
  const [settings, own, themeId] = await Promise.all([
    cartUpsellSettings(tx, storeId),
    liveThemeSettings(tx, storeId).then(drawerThemeFromTheme),
    mainThemeId(tx),
  ])
  const bundle = themeId ? await loadThemeBundle(tx, themeId) : null
  const base = bundle
    ? drawerThemeFromLiquid(
        bundle.settings,
        bundle.settingsSchema as { settings?: unknown[] }[],
        own,
      )
    : own
  const custom = drawerColoursActive(settings.colours)
  return {
    theme: withDrawerColours(base, settings.colours),
    base,
    liquid: Boolean(bundle),
    custom,
    pageVars:
      Boolean(bundle) &&
      !custom &&
      setsPageColourVars([bundle?.layout ?? null, ...(bundle?.snippets.values() ?? [])]),
  }
}
