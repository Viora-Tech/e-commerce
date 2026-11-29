/** SOURCE OF TRUTH: cartDrawerTheme — WHAT: the live theme's colours for the Cart drawer: an imported Liquid theme's own settings, else our theme's / WHY: the admin editor's preview and an imported theme's storefront paint the drawer in the store's colours; our themes' storefront reads its CSS variables instead */
import type { DrawerTheme } from '@commerce/blocks/cart-upsell'
import type { StoreTx } from '@commerce/db'
import { liveThemeSettings } from '../theme/library'
import { mainThemeId } from '../theme/templates'
import { loadThemeBundle } from '../theme-import/bundle-store'
import { drawerThemeFromLiquid, drawerThemeFromTheme } from './theme-colours'

/** The live theme's drawer colours, and whether that theme is an imported Liquid one. */
export async function cartDrawerTheme(
  tx: StoreTx,
  storeId: string,
): Promise<{ theme: DrawerTheme; liquid: boolean }> {
  const own = drawerThemeFromTheme(await liveThemeSettings(tx, storeId))
  const themeId = await mainThemeId(tx)
  const bundle = themeId ? await loadThemeBundle(tx, themeId) : null
  if (!bundle) return { theme: own, liquid: false }
  return {
    theme: drawerThemeFromLiquid(
      bundle.settings,
      bundle.settingsSchema as { settings?: unknown[] }[],
      own,
    ),
    liquid: true,
  }
}
