import 'server-only'
import { themeTemplate } from '@commerce/db'
import { and, eq, sql } from 'drizzle-orm'
import { liveThemeId } from './live-theme-id'
import { storeRead } from './store-cache'

/**
 * Any node drawn from the cookie: our "Recently viewed" section, the Blocks theme's one, or a
 * Blocks Product grid set to "Recently viewed" (`source: 'recent'`).
 */
const SHOWS_RECENT =
  '$.** ? (@.type == "RecentlyViewed" || @.type == "BlocksRecentlyViewed" || @.source == "recent")'

/**
 * Whether the theme the shopper sees has a "Recently viewed" section in any template, cached per
 * store version. Only then does the product page save the `recently_viewed` cookie: the server
 * draws that row from it, so the cookie keeps every later page out of the shared cache
 * (`lib/edge-cache.ts`). An imported Liquid theme draws its own row in the browser and never
 * needs it. A theme preview, or a store without a theme (the default templates), counts as yes.
 */
export async function recentlyViewedShown(storeId: string, preview: boolean): Promise<boolean> {
  if (preview) return true
  const themeId = await liveThemeId(storeId)
  if (!themeId) return true
  return storeRead(storeId, `recently-viewed-shown|${themeId}`, async (tx) => {
    const [row] = await tx
      .select({ id: themeTemplate.id })
      .from(themeTemplate)
      .where(
        and(
          eq(themeTemplate.themeId, themeId),
          sql`jsonb_path_exists(${themeTemplate.sections}, ${SHOWS_RECENT}::jsonpath)`,
        ),
      )
      .limit(1)
    return row !== undefined
  })
}
