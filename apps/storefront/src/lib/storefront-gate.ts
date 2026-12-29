import 'server-only'
import { settingsSecret } from '@commerce/config'
import {
  ACCESS_COOKIE,
  ACCESS_MAX_AGE,
  type BannerRegions,
  parseCustomerPrivacySettings,
  parsePreferences,
  readThemePreviewToken,
  searchIndexable,
  signStorefrontAccess,
  verifyStorefrontAccess,
} from '@commerce/core'
import { store, withStore } from '@commerce/db'
import { eq } from 'drizzle-orm'
import { db } from './db'
import { dropOnStoreChange, watchStoreChanges } from './store-changes'

/** Cookie that keeps a theme preview (opened from the admin's Preview button) across pages. */
export const PREVIEW_COOKIE = 'wc_theme_preview'
export const PREVIEW_MAX_AGE = 60 * 60
export { ACCESS_COOKIE, ACCESS_MAX_AGE }

type Lock = {
  enabled: boolean
  password: string
  /** Search engines may crawl and index (password page off, indexing on). */
  search: boolean
  /** AI crawlers may too; never when search engines may not. */
  ai: boolean
  /** Preferences › Storefront speed: imported-theme pages go out as plain HTML (`lib/plain-html`). */
  plainHtml: boolean
  /** The product page is drawn by the Bun + Hono service (`lib/hono-island`); off by default. */
  honoProduct: boolean
  /** Preferences › Product feeds: `/feeds/products.xml` and `.csv` answer; off by default. */
  productFeed: boolean
  /** Settings › Customer privacy: who sees the cookie banner (`lib/consent-region.ts`). */
  bannerRegions: BannerRegions
  /** Settings › Customer privacy: the banner version answers must match where it asks. */
  bannerVersion: number
}

const LOCK_TTL_MS = 10_000
const locks = new Map<string, { lock: Lock; expiresAt: number }>()

/** A save to the store row (its preferences) drops its lock at once (`store-changes.ts`). */
const watch = watchStoreChanges(
  dropOnStoreChange({ store: (storeId) => locks.delete(storeId), all: () => locks.clear() }),
)

/**
 * Whether the store's password page is on, its password, and which crawlers are welcome
 * (Preferences › Search engine visibility). Cached briefly per
 * process so the proxy does not read preferences on every request; turning the
 * password on or off takes effect at once (the store row notifies), within the TTL if the
 * listener is down. One entry per store, so the map is bounded by the number of stores.
 */
export async function storefrontLock(storeId: string): Promise<Lock> {
  watch()
  const hit = locks.get(storeId)
  if (hit && hit.expiresAt > Date.now()) return hit.lock
  const { prefs, privacy } = await withStore(db(), storeId, async (tx) => {
    const [row] = await tx
      .select({ preferences: store.preferences })
      .from(store)
      .where(eq(store.id, storeId))
    return {
      prefs: parsePreferences(row?.preferences),
      privacy: parseCustomerPrivacySettings(row?.preferences),
    }
  })
  const search = searchIndexable(prefs)
  const lock = {
    enabled: prefs.password.enabled,
    password: prefs.password.password,
    search,
    ai: search && prefs.indexing.aiCrawlers,
    plainHtml: prefs.delivery.plainHtml,
    // The Hono pilot's page does not draw "Lowest price in the last 30 days" yet: Next draws it.
    honoProduct: prefs.delivery.honoProduct && !prefs.pricing.lowestPrice30Days,
    productFeed: prefs.feeds.products,
    bannerRegions: privacy.bannerRegions,
    bannerVersion: privacy.bannerVersion,
  }
  locks.set(storeId, { lock, expiresAt: Date.now() + LOCK_TTL_MS })
  return lock
}

/** The theme a signed preview token asks for: `{ themeId: null }` means the live theme. */
export function readPreview(storeId: string, token: string | null | undefined) {
  const s = settingsSecret()
  if (!token || !s) return null
  return readThemePreviewToken({ secret: s, storeId, token })
}

export function hasAccess(storeId: string, password: string, token: string | undefined): boolean {
  const s = settingsSecret()
  return Boolean(s) && verifyStorefrontAccess({ secret: s, storeId, password, token })
}

export function accessToken(storeId: string, password: string): string {
  return signStorefrontAccess({ secret: settingsSecret(), storeId, password })
}
