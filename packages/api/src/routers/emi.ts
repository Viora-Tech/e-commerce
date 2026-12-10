import { permissions } from '@commerce/core'
import type { StoreTx } from '@commerce/db'
import { EMI_PAY_LATER_ID, EmiWidgetSettingsPatchSchema } from '@commerce/plugin-emi/offer'
import { ORPCError } from '@orpc/server'
import { z } from 'zod'
import { can } from '../procedures'
import { getStoreApps } from '../services/apps.service'
import {
  getEmiSettings,
  listEmiOfferCodes,
  saveEmiSettings,
  tryEmiVariant,
} from '../services/emi.service'

type Ctx = { tx: StoreTx; scope: { storeId: string } }

async function requireInstalled(context: Ctx) {
  const apps = await getStoreApps(context.tx, context.scope.storeId)
  if (!apps.installed.includes(EMI_PAY_LATER_ID)) {
    throw new ORPCError('PRECONDITION_FAILED', { message: 'Install the EMI & offers app first' })
  }
}

export const emiRouter = {
  /** The store's discount codes, for the Offers card's picker (only picked ones reach shoppers). */
  offerCodes: can(permissions.DISCOUNTS_READ).handler(async ({ context }) => {
    await requireInstalled(context)
    return listEmiOfferCodes(context.tx)
  }),
  /** "Try a product": what one variant's product page shows with the saved settings, and why. */
  tryVariant: can(permissions.PRODUCTS_READ)
    .input(z.object({ variantId: z.uuid() }))
    .handler(async ({ context, input }) => {
      await requireInstalled(context)
      const result = await tryEmiVariant(context.tx, context.scope.storeId, input.variantId)
      if (!result) throw new ORPCError('NOT_FOUND', { message: 'Product not found' })
      return result
    }),
  settings: {
    get: can(permissions.SETTINGS_READ).handler(async ({ context }) => {
      await requireInstalled(context)
      return getEmiSettings(context.tx, context.scope.storeId)
    }),
    save: can(permissions.SETTINGS_MANAGE)
      .input(EmiWidgetSettingsPatchSchema)
      .handler(async ({ context, input }) => {
        await requireInstalled(context)
        return saveEmiSettings(context.tx, context.scope.storeId, input)
      }),
  },
}
