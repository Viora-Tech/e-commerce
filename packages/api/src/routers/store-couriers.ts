/** SOURCE OF TRUTH: the courier switch procedures — WHAT: the connected couriers with their on/off state, and the switch / WHY: kept out of store.ts (500-line cap) and spread into `storeRouter`, so the paths are `store.courierStates` and `store.setCourierActive` */
import { settingsSecret } from '@commerce/config'
import { permissions } from '@commerce/core'
import { z } from 'zod'
import { can } from '../procedures'
import { storeRegistries } from '../services/apps.service'
import { courierStates, setCourierActive } from '../services/courier-switch.service'

export const courierSwitchProcedures = {
  /**
   * The connected courier apps, each switched on or off, with what switching it off would leave
   * without a courier (`impact`): the last one on, the only one taking cash on delivery, the
   * delivery rules and calculated rates nothing else can serve.
   */
  courierStates: can(permissions.SETTINGS_READ).handler(async ({ context }) => {
    const { shipping } = await storeRegistries(context.tx, context.scope.storeId)
    return courierStates(context.tx, context.scope.storeId, shipping, settingsSecret())
  }),

  /**
   * Switch a connected courier app off or on. Off: it gets no new orders (checkout prices,
   * booking, order push, return pickups), its login is kept, and parcels already booked with it
   * keep their tracking, cancel, labels, failed-delivery actions and charges.
   */
  setCourierActive: can(permissions.SETTINGS_MANAGE)
    .input(z.object({ providerId: z.string().min(1).max(60), active: z.boolean() }))
    .handler(async ({ context, input }) => {
      const { shipping } = await storeRegistries(context.tx, context.scope.storeId)
      return setCourierActive(
        context.tx,
        context.scope.storeId,
        shipping,
        input.providerId,
        input.active,
      )
    }),
}
