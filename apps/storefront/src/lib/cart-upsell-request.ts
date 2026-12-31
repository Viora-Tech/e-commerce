import 'server-only'
import type { DrawerTheme } from '@commerce/blocks/cart-upsell'
import { settingsSecret } from '@commerce/config'
import {
  type CartDrawerConfig,
  cartDrawerTheme,
  cartPreviewDraft,
  type DrawerArm,
  drawerArm,
  liveCartDrawers,
} from '@commerce/core'
import { isBotUserAgent } from '@commerce/core/marketing'
import { cookies, headers } from 'next/headers'
import { cache } from 'react'
import { analyticsAllowed } from './consent-cookie'
import { storeRead } from './store-cache'
import { inStore } from './store-context'
import { parseVisitorId, VISITOR_COOKIE } from './visitor-cookie'

/**
 * Which Cart drawer & upsells config this request gets: the sandbox preview's draft (a signed
 * link set `wc_cart_preview`; the `wc_` prefix keeps the page out of the CDN), else Version B
 * for a measured visitor the A/B split draws into it, else the live Version A. The live versions
 * are one cached read per store version.
 */

/** The cookie the preview link sets (`app/-s/[storeId]/cart-preview/route.ts`). */
export const CART_PREVIEW_COOKIE = 'wc_cart_preview'

type RequestCartDrawer = {
  config: CartDrawerConfig
  drawerId: string
  arm: DrawerArm
  /** A draft shown through the preview link: nothing is recorded, nothing is live. */
  preview: boolean
  /**
   * An imported Liquid theme's colours (read from its settings), with the merchant's own drawer
   * colours on top; null on our themes, whose CSS variables the drawer reads on the page, unless
   * the merchant set the drawer's own colours (then our theme's colours with theirs on top).
   */
  theme: DrawerTheme | null
}

/**
 * The drawer's colours when the page's own CSS variables are not enough: an imported theme, or
 * the merchant's own drawer colours. Cached per store version.
 */
async function liquidDrawerTheme(storeId: string): Promise<DrawerTheme | null> {
  const look = await storeRead(storeId, 'cart-drawer-theme', (tx) => cartDrawerTheme(tx, storeId))
  // A theme on our colour variables: the page's, so the drawer follows its dark mode.
  if (look.liquid) return look.pageVars ? { ...look.theme, pageVars: true } : look.theme
  // Our theme with the merchant's own colours: the page already has the theme's font.
  return look.custom ? { ...look.theme, font: null } : null
}

/** The live versions, cached per store version (a publish clears it). */
export function liveCartDrawersCached(storeId: string) {
  return storeRead(storeId, 'cart-upsell-versions', (tx) => liveCartDrawers(tx, storeId))
}

/** The anonymous visitor id, after a yes to analytics and not for a crawler. */
async function measuredVisitor(storeId: string): Promise<string | null> {
  try {
    if (!(await analyticsAllowed(storeId))) return null
    if (isBotUserAgent((await headers()).get('user-agent'))) return null
    return parseVisitorId((await cookies()).get(VISITOR_COOKIE)?.value)
  } catch {
    return null
  }
}

/** The preview link's draft, when this browser opened a valid one. */
async function previewDraft(storeId: string): Promise<RequestCartDrawer | null> {
  let token: string | undefined
  try {
    token = (await cookies()).get(CART_PREVIEW_COOKIE)?.value
  } catch {
    return null
  }
  if (!token) return null
  const found = await inStore(storeId, (tx) => cartPreviewDraft(tx, token, settingsSecret()))
  return found
    ? {
        config: found.config,
        drawerId: found.id,
        arm: 'a',
        preview: true,
        theme: await liquidDrawerTheme(storeId),
      }
    : null
}

/** This request's drawer, once per request; null when the app is not live (and no preview). */
export const requestCartDrawer = cache(
  async (storeId: string): Promise<RequestCartDrawer | null> => {
    const live = await liveCartDrawersCached(storeId)
    if (!live.installed) return null
    const preview = await previewDraft(storeId)
    if (preview) return preview
    if (!live.a) return null
    if (live.b) {
      const arm = drawerArm({
        testId: live.b.id,
        visitorId: await measuredVisitor(storeId),
        trafficPercent: live.b.trafficPercent,
      })
      if (arm === 'b') {
        const theme = await liquidDrawerTheme(storeId)
        return { config: live.b.config, drawerId: live.b.id, arm, preview: false, theme }
      }
    }
    const theme = await liquidDrawerTheme(storeId)
    return { config: live.a.config, drawerId: live.a.id, arm: 'a', preview: false, theme }
  },
)
