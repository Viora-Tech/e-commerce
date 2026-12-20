/** SOURCE OF TRUTH: switched off couriers on the Delivery options pages
 * WHAT:  Which of the store's switched off courier apps a rule or option names by itself: by the
 *        app ("via RapidShyp") or by its own carrier ("Delhivery").
 * WHY:   A rule that names a courier checkout no longer asks must say so ("Delhivery: Off").
 * WHERE: rule-row.tsx, rule-dialog.tsx. Pure.
 */
import type { RouteSelector } from '@commerce/core/delivery-options'
import type { Overview } from './format'

export type OffApp = Overview['offApps'][number]

export const offAppsNamed = (
  selectors: readonly RouteSelector[],
  offApps: readonly OffApp[],
): OffApp[] =>
  offApps.filter((app) =>
    selectors.some(
      (s) =>
        s.channel === app.id ||
        (app.carrier !== null &&
          s.carrier === app.carrier &&
          (!s.channel || s.channel === 'any' || s.channel === 'direct')),
    ),
  )
