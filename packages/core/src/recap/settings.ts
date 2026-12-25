/** SOURCE OF TRUTH: Year recap app state — WHAT: whether the store installed the app, and reading and saving its settings in `store.apps.settings` / WHY: the admin, the API guard, the storefront page and the sender read one place */
import { type StoreTx, store } from '@commerce/db'
import { eq } from 'drizzle-orm'
import { lockStoreApps } from '../apps/locked'
import { appSettingsOf, parseAppsSettings, withAppSettings } from '../apps/settings'
import {
  parseYearRecapSettings,
  YEAR_RECAP_APP_ID,
  type YearRecapSettings,
  YearRecapSettingsSchema,
} from './schemas'

export async function yearRecapState(
  tx: StoreTx,
  storeId: string,
): Promise<{ installed: boolean; settings: YearRecapSettings }> {
  const [s] = await tx.select({ apps: store.apps }).from(store).where(eq(store.id, storeId))
  const apps = parseAppsSettings(s?.apps)
  return {
    installed: apps.installed.includes(YEAR_RECAP_APP_ID),
    settings: parseYearRecapSettings(appSettingsOf(apps, YEAR_RECAP_APP_ID)),
  }
}

/** Save the settings under the apps lock, so an install at the same time is not lost. */
export async function saveYearRecapSettings(
  tx: StoreTx,
  storeId: string,
  input: unknown,
): Promise<YearRecapSettings> {
  const settings = YearRecapSettingsSchema.parse(input)
  const apps = await lockStoreApps(tx, storeId)
  await tx
    .update(store)
    .set({ apps: withAppSettings(apps, YEAR_RECAP_APP_ID, settings) })
    .where(eq(store.id, storeId))
  return settings
}
