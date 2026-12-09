import {
  appSettingsOf,
  describeDiscountValue,
  lockStoreApps,
  parseAppsSettings,
  parsePaymentSettings,
  withAppSettings,
} from '@commerce/core'
import type { StoreTx } from '@commerce/db'
import { discount, store } from '@commerce/db'
import {
  applyEmiSettingsPatch,
  EMI_PAY_LATER_ID,
  EMI_PROVIDERS,
  type EmiProvider,
  type EmiProviderStatus,
  type EmiReadiness,
  type EmiWidgetSettings,
  type EmiWidgetSettingsPatch,
  emiProviderStatus,
  emiReadiness,
  parseEmiWidgetSettings,
  razorpayKeyIdOf,
} from '@commerce/plugin-emi/offer'
import { and, desc, eq, isNull } from 'drizzle-orm'

/** What the app's settings page shows: the saved settings and whether shoppers see an offer yet. */
type EmiSettingsView = {
  settings: EmiWidgetSettings
  readiness: EmiReadiness
  /** True when Razorpay's own widget will show (Razorpay ticked and a key id saved). */
  officialWidget: boolean
  /** Every provider the app can show, ticked or not, with what it still needs. */
  providers: { id: EmiProvider; status: EmiProviderStatus }[]
}

async function loadRow(tx: StoreTx, storeId: string, lock = false) {
  // About to write store.apps back: hold the row lock first (lockStoreApps), so no writer is lost.
  if (lock) await lockStoreApps(tx, storeId)
  const [s] = await tx
    .select({ apps: store.apps, payments: store.payments })
    .from(store)
    .where(eq(store.id, storeId))
  return { apps: parseAppsSettings(s?.apps), payments: parsePaymentSettings(s?.payments) }
}

function viewOf(settings: EmiWidgetSettings, payments: ReturnType<typeof parsePaymentSettings>) {
  return {
    settings,
    readiness: emiReadiness(settings, payments),
    officialWidget: razorpayKeyIdOf(settings, payments) !== null,
    providers: EMI_PROVIDERS.map((id) => ({ id, status: emiProviderStatus(id, payments) })),
  } satisfies EmiSettingsView
}

export async function getEmiSettings(tx: StoreTx, storeId: string): Promise<EmiSettingsView> {
  const { apps, payments } = await loadRow(tx, storeId)
  return viewOf(parseEmiWidgetSettings(appSettingsOf(apps, EMI_PAY_LATER_ID)), payments)
}

/** Saved inside `store.apps` under the app's id; the install list and other apps are untouched. */
export async function saveEmiSettings(
  tx: StoreTx,
  storeId: string,
  input: EmiWidgetSettingsPatch,
): Promise<EmiSettingsView> {
  const { apps, payments } = await loadRow(tx, storeId, true)
  const current = parseEmiWidgetSettings(appSettingsOf(apps, EMI_PAY_LATER_ID))
  const next = applyEmiSettingsPatch(current, input)
  await tx
    .update(store)
    .set({ apps: withAppSettings(apps, EMI_PAY_LATER_ID, next) })
    .where(eq(store.id, storeId))
  return viewOf(next, payments)
}

/** One discount code the Offers card can pick (EMI & offers app). */
export type EmiOfferCode = {
  id: string
  code: string
  title: string
  /** "10% off", "₹200 off", "Free shipping". */
  value: string
  /** Shows to shoppers today: on, started and not ended (picked codes outside it stay hidden). */
  live: boolean
}

/** Most codes the picker lists, newest first. */
const CODES_LISTED = 200

/**
 * The store's own discount codes for the Offers card's picker, newest first. Only the merchant
 * sees this list; shoppers see a code only after it is picked and saved (`dealDiscountsFor`).
 */
export async function listEmiOfferCodes(tx: StoreTx, now = new Date()): Promise<EmiOfferCode[]> {
  const rows = await tx
    .select()
    .from(discount)
    .where(and(eq(discount.kind, 'code'), isNull(discount.managedBy)))
    .orderBy(desc(discount.createdAt))
    .limit(CODES_LISTED)
  return rows
    .filter((d): d is typeof d & { code: string } => d.code !== null)
    .map((d) => ({
      id: d.id,
      code: d.code,
      title: d.title,
      value: describeDiscountValue(d),
      live:
        d.status === 'active' &&
        (!d.startsAt || d.startsAt <= now) &&
        (!d.endsAt || d.endsAt >= now),
    }))
}
