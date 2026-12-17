/** SOURCE OF TRUTH: Quantity breaks app settings on the store — WHAT: whether the app is installed, and reading and saving its two switches in `store.apps.settings` / WHY: the storefront's cart, the admin and the router guard read one place */
import { type StoreTx, store } from '@commerce/db'
import { eq } from 'drizzle-orm'
import { lockStoreApps } from '../apps/locked'
import { appSettingsOf, parseAppsSettings, withAppSettings } from '../apps/settings'
import {
  parseQuantityBreaksSettings,
  QUANTITY_BREAKS_APP_ID,
  type QuantityBreaksSettings,
  QuantityBreaksSettingsSchema,
} from './schemas'

export async function quantityBreaksState(
  tx: StoreTx,
  storeId: string,
): Promise<{ installed: boolean; settings: QuantityBreaksSettings }> {
  const [s] = await tx.select({ apps: store.apps }).from(store).where(eq(store.id, storeId))
  const apps = parseAppsSettings(s?.apps)
  return {
    installed: apps.installed.includes(QUANTITY_BREAKS_APP_ID),
    settings: parseQuantityBreaksSettings(appSettingsOf(apps, QUANTITY_BREAKS_APP_ID)),
  }
}

/** Save the switches under the apps lock, so an install at the same time is not lost. */
export async function saveQuantityBreaksSettings(
  tx: StoreTx,
  storeId: string,
  input: unknown,
): Promise<QuantityBreaksSettings> {
  const settings = QuantityBreaksSettingsSchema.parse(input)
  const apps = await lockStoreApps(tx, storeId)
  await tx
    .update(store)
    .set({ apps: withAppSettings(apps, QUANTITY_BREAKS_APP_ID, settings) })
    .where(eq(store.id, storeId))
  return settings
}
