/** SOURCE OF TRUTH: courier wallet procedures — WHAT: the wallet cards, Refresh and a balance typed in by hand / WHY: kept out of shipments.ts (500-line cap) and spread into `shipmentsRouter`, so the paths are `shipments.wallets`, `shipments.refreshWallet` and `shipments.recordWalletBalance` */
import { settingsSecret } from '@commerce/config'
import { permissions } from '@commerce/core'
import { z } from 'zod'
import { can } from '../procedures'
import { storeRegistries } from '../services/apps.service'
import {
  listWalletCards,
  recordWallet,
  refreshWallet,
} from '../services/shipments-operations.service'

export const walletProcedures = {
  /** One card per connected courier - each has its own account and balance. */
  wallets: can(permissions.ORDERS_READ).handler(async ({ context }) => {
    const { shipping } = await storeRegistries(context.tx, context.scope.storeId)
    return listWalletCards(context.tx, context.scope.storeId, shipping, settingsSecret())
  }),

  refreshWallet: can(permissions.ORDERS_FULFIL)
    .input(
      z.object({
        providerId: z.string().min(1),
        lowBalanceThresholdPaise: z.number().int().min(0).optional(),
      }),
    )
    .handler(async ({ context, input }) => {
      const { shipping } = await storeRegistries(context.tx, context.scope.storeId)
      return refreshWallet(
        context.tx,
        context.scope.storeId,
        shipping,
        settingsSecret(),
        input.providerId,
        input.lowBalanceThresholdPaise,
      )
    }),

  recordWalletBalance: can(permissions.ORDERS_FULFIL)
    .input(z.object({ providerId: z.string().min(1), balancePaise: z.number().int().min(0) }))
    .handler(async ({ context, input }) => {
      const { shipping } = await storeRegistries(context.tx, context.scope.storeId)
      return recordWallet(
        context.tx,
        context.scope.storeId,
        shipping,
        settingsSecret(),
        input.providerId,
        input.balancePaise,
      )
    }),
}
