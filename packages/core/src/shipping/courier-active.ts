/** SOURCE OF TRUTH: a courier's Active/Inactive switch — WHAT: switching a connected courier app
 * off and on, which couriers may get new work, and what switching one off would leave without a
 * courier / WHY: like the payment gateways' switch (payments/modes.ts), off keeps the login and
 * every setting; unlike a gateway the courier stays in `enabled`, because parcels already booked
 * with it still need its tracking, cancel, labels, failed deliveries and bill.
 *
 * New work (prices, estimates, booking, order push, return pickups) reads
 * `activeShippingProviders` / `activeProviderById`; a parcel already booked reads
 * `connectedShippingProviders` / `connectedProviderById` (all in ./settings.ts).
 */
import type { RouteSelector } from './delivery-options/config'
import { appCouldServe } from './delivery-options/routes'
import type { CourierRuleSettings } from './settings'

type Switchable = { enabled: string[]; inactive?: string[] | undefined }

/** True when the merchant switched this courier off (its login is kept). */
export const isCourierInactive = (s: Pick<Switchable, 'inactive'>, id: string): boolean =>
  s.inactive?.includes(id) ?? false

/** The couriers that may get new work: connected and not switched off, in preference order. */
export const activeCourierIds = (s: Switchable): string[] =>
  s.enabled.filter((id) => !isCourierInactive(s, id))

/** Switch a courier off or on. Its place in the preference order and its login stay. */
export function withCourierActive<S extends Switchable>(
  s: S,
  id: string,
  active: boolean,
): S & { inactive: string[] } {
  const others = (s.inactive ?? []).filter((x) => x !== id)
  return { ...s, inactive: active ? others : [...others, id] }
}

/** A connected courier as the switch's warnings read it. */
export type SwitchCourier = { id: string; active: boolean; cod: boolean }

/** A rule or delivery option that names couriers: what the shopper reads it by, and the routes. */
export type NamedRoutes = { name: string; selectors: readonly RouteSelector[] }

/** What switching one courier off would leave without a courier. */
export type CourierOffImpact = {
  /** No other courier would get new orders. */
  last: boolean
  /** No other active courier takes cash on delivery. */
  onlyCod: boolean
  /** Product route rules and delivery options that no other active courier can serve. */
  rules: string[]
  /** "Calculated by courier" shipping rates priced by it: not offered while it is off. */
  rates: string[]
  /** The booking rule ("Which courier ships") names it; the cheapest is picked instead. */
  bookingRule: boolean
}

const servedBy = (sel: RouteSelector, couriers: readonly SwitchCourier[]): boolean =>
  couriers.some((c) => appCouldServe(c.id, sel))

const ruleNames = (rule: CourierRuleSettings, id: string): boolean =>
  rule.mode === 'preferred'
    ? rule.providerId === id
    : rule.mode === 'per_zone' && rule.zones.some((z) => z.providerId === id)

/** The warnings before switching `id` off. Only what it would change: never what is off already. */
export function courierOffImpact(
  id: string,
  facts: {
    couriers: readonly SwitchCourier[]
    routes: readonly NamedRoutes[]
    rates: readonly { name: string; courierAppId: string }[]
    courierRule: CourierRuleSettings
  },
): CourierOffImpact {
  const now = facts.couriers.filter((c) => c.active)
  const left = now.filter((c) => c.id !== id)
  const me = now.find((c) => c.id === id)
  return {
    last: left.length === 0,
    onlyCod: (me?.cod ?? false) && !left.some((c) => c.cod),
    rules: facts.routes
      .filter(
        (r) =>
          r.selectors.some((s) => servedBy(s, now)) && !r.selectors.some((s) => servedBy(s, left)),
      )
      .map((r) => r.name),
    rates: facts.rates.filter((r) => r.courierAppId === id).map((r) => r.name),
    bookingRule: ruleNames(facts.courierRule, id),
  }
}
