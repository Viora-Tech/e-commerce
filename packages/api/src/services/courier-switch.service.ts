/** SOURCE OF TRUTH: the courier Active/Inactive switch in the API — WHAT: the connected courier apps with what switching each one off would leave uncovered, and the switch itself / WHY: the app pages and Settings › Shipping must warn the same way, and only this writes `store.shipping.inactive` */
import {
  activeCourierIds,
  type CourierOffImpact,
  connectedShippingProviders,
  courierOffImpact,
  deliveryOptionsInstalled,
  isCourierInactive,
  loadDeliveryConfig,
  type NamedRoutes,
  parseShippingSettings,
  type SwitchCourier,
  withCourierActive,
} from '@commerce/core'
import { type StoreTx, shippingRate, store } from '@commerce/db'
import { type ShippingRegistry, servesDestination } from '@commerce/shipping'
import { ORPCError } from '@orpc/server'
import { eq, isNotNull } from 'drizzle-orm'
import { loadShippingSettings, updateStoreShipping } from './shipping.service'

/** The pretend courier for development has its own switch (Settings › Shipping › Demo courier). */
const DEMO_COURIER = 'fake'

export type CourierState = {
  id: string
  label: string
  active: boolean
  /** What switching it off would leave without a courier; null while it is off already. */
  impact: CourierOffImpact | null
}

/** Enabled rules, and options that allow only some couriers, with the routes they name. */
async function namedRoutes(tx: StoreTx, storeId: string): Promise<NamedRoutes[]> {
  if (!(await deliveryOptionsInstalled(tx, storeId))) return []
  const config = await loadDeliveryConfig(tx, storeId)
  return [
    ...config.rules
      .filter((r) => r.enabled)
      .map((r) => ({ name: r.name, selectors: [...r.routes, ...r.alternatives] })),
    ...config.options.flatMap((o) =>
      o.enabled && o.routes.mode === 'allow'
        ? [{ name: o.name, selectors: o.routes.selectors }]
        : [],
    ),
  ]
}

/** The store's connected courier apps in preference order, switched off ones too. */
export async function courierStates(
  tx: StoreTx,
  storeId: string,
  registry: ShippingRegistry,
  secret: string,
): Promise<CourierState[]> {
  const settings = await loadShippingSettings(tx, storeId)
  const ids = settings.enabled.filter((id) => id !== DEMO_COURIER && registry.get(id))
  if (ids.length === 0) return []
  const working = connectedShippingProviders(registry, settings, secret).providers
  const on = new Set(activeCourierIds(settings))
  const couriers: SwitchCourier[] = working
    .filter((p) => ids.includes(p.id))
    .map((p) => ({
      id: p.id,
      active: on.has(p.id),
      // India Post takes cash on delivery only when its own switch says so.
      cod:
        settings.policy.codAllowed &&
        servesDestination(p, 'IN') &&
        (settings.providers[p.id]?.codEnabled ?? 'true') === 'true',
    }))
  const routes = await namedRoutes(tx, storeId)
  const rates = await tx
    .select({ name: shippingRate.name, courierAppId: shippingRate.courierAppId })
    .from(shippingRate)
    .where(isNotNull(shippingRate.courierAppId))
  const facts = {
    couriers,
    routes,
    rates: rates.flatMap((r) =>
      r.courierAppId ? [{ name: r.name, courierAppId: r.courierAppId }] : [],
    ),
    courierRule: settings.courierRule,
  }
  return ids.map((id) => ({
    id,
    label: registry.get(id)?.label ?? id,
    active: on.has(id),
    impact: on.has(id) ? courierOffImpact(id, facts) : null,
  }))
}

/**
 * Switch a connected courier off (no new work; its login, settings and booked parcels stay) or on.
 * Only `inactive` changes: the rest of the stored settings, with its encrypted login, is written
 * back as it was read.
 */
export async function setCourierActive(
  tx: StoreTx,
  storeId: string,
  registry: ShippingRegistry,
  providerId: string,
  active: boolean,
): Promise<{ active: boolean }> {
  const [s] = await tx
    .select({ shipping: store.shipping })
    .from(store)
    .where(eq(store.id, storeId))
    .for('update')
  const settings = parseShippingSettings(s?.shipping)
  if (!settings.enabled.includes(providerId) || !registry.get(providerId)) {
    throw new ORPCError('BAD_REQUEST', { message: 'Connect this courier first.' })
  }
  if (isCourierInactive(settings, providerId) === !active) return { active }
  const { inactive } = withCourierActive(settings, providerId, active)
  await updateStoreShipping(tx, storeId, { ...(s?.shipping as object), inactive })
  return { active }
}
