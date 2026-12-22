import 'server-only'
import { getTheme, liveThemeSettings, publishedPolicyLinks } from '@commerce/core'
import { market, navigationMenu, store } from '@commerce/db'
import { eq } from 'drizzle-orm'
import { cookies, headers } from 'next/headers'
import { abThemeId } from './rollout-ab'
import { storeRead } from './store-cache'
import { inStore } from './store-context'
import { readPreview } from './storefront-gate'
import { isRerender, RERENDER_COOKIE } from './themed-rerender'

/*
 * What the store layout (`app/-s/[storeId]/layout.tsx`) reads before it draws: the theme, the
 * store row, the preview and the market count, each cached per store version. Kept beside the
 * layout so the layout file stays one component.
 */

/**
 * An imported theme's own cart drawer, cart notification and free-shipping bar (Dawn and its
 * family, plus the common app slots): hidden while the Cart drawer app's drawer is live, so a
 * shopper never sees two carts or two different free-shipping messages.
 */
export const THEME_CART_HIDE_CSS =
  'cart-drawer,cart-notification,#CartDrawer,#cart-notification,.cart-notification-wrapper,.free-shipping-bar,.cart-drawer__free-shipping{display:none!important}'

/** The theme preview the proxy verified and forwarded, if any. */
export async function previewRequest(storeId: string) {
  const h = await headers()
  const preview = readPreview(storeId, h.get('x-theme-preview'))
  return preview ? { ...preview, inFrame: h.get('sec-fetch-dest') === 'iframe' } : null
}

/**
 * The browser's second load of a not-found page under an imported theme (`lib/themed-rerender.ts`):
 * the page renders inside a Suspense boundary, so the theme's shell is rendered on the server.
 */
export async function themedRerender() {
  const pathname = (await headers()).get('x-pathname') ?? '/'
  return isRerender((await cookies()).get(RERENDER_COOKIE)?.value, pathname)
}

/**
 * The live theme's settings, cached per store version; an A/B rollout's Treatment theme's for a
 * visitor in that arm (`lib/rollout-ab.ts`).
 */
export async function liveTheme(storeId: string) {
  const tested = await abThemeId(storeId)
  const treatment = tested
    ? await storeRead(storeId, `theme-settings|${tested}`, (tx) => getTheme(tx, tested))
    : null
  return (
    treatment?.settings ??
    storeRead(storeId, 'live-theme-settings', (tx) => liveThemeSettings(tx, storeId))
  )
}

/**
 * The theme settings this request draws with (the previewed theme's, else the live one's) and
 * whether it is a preview: what a page needs beside the layout (the EMI offers embed).
 */
export async function requestThemeSettings(storeId: string) {
  const preview = await previewRequest(storeId)
  const previewed = preview?.themeId
    ? await inStore(storeId, (tx) => getTheme(tx, preview.themeId as string))
    : null
  return { theme: previewed?.settings ?? (await liveTheme(storeId)), preview: preview !== null }
}

/** What every page's layout reads from the store, cached per store version. */
export function layoutData(storeId: string) {
  return storeRead(storeId, 'layout', async (tx) => {
    const [s] = await tx
      .select({
        name: store.name,
        preferences: store.preferences,
        navigation: store.navigation,
        apps: store.apps,
        moneyFormat: store.moneyFormat,
        /** Settings → Returns: whether the footer shows "Return or claim" (`returnsLinkShown`). */
        returns: store.returns,
      })
      .from(store)
      .where(eq(store.id, storeId))
    return {
      current: s ?? null,
      menus: await tx.select().from(navigationMenu),
      policies: await publishedPolicyLinks({ tx, storeId }),
    }
  })
}

/** How many markets shoppers can be in (the primary is always on), cached per store version. */
export function liveMarketCount(storeId: string) {
  return storeRead(storeId, 'live-market-count', async (tx) => {
    const rows = await tx.select({ id: market.id }).from(market).where(eq(market.enabled, true))
    return rows.length
  })
}
