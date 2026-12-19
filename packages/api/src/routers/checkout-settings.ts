import { settingsSecret } from '@commerce/config'
import {
  CheckoutSettingsSchema,
  checkoutCodeReadiness,
  loadCheckoutSettings,
  loadCustomerAccountSettings,
  PaymentAdjustmentSchema,
  permissions,
  saveCheckoutSettings,
} from '@commerce/core'
import { loadPincodeDirectory } from '@commerce/shipping/pincode-directory'
import { z } from 'zod'
import { can } from '../procedures'
import { storeRegistries } from '../services/apps.service'

/** Whether PIN code autofill has its data file on this deployment; a broken file counts as missing. */
async function pincodeDirectoryInstalled(): Promise<boolean> {
  try {
    return (await loadPincodeDirectory()) !== null
  } catch {
    return false
  }
}

/** Settings → Checkout: contact fields, minimum order and cash on delivery rules. */
export const checkoutSettingsRouter = {
  get: can(permissions.SETTINGS_READ).handler(async ({ context }) => ({
    ...(await loadCheckoutSettings({ tx: context.tx, storeId: context.scope.storeId })),
    pincodeDirectory: await pincodeDirectoryInstalled(),
  })),

  /** Whether this store can send the checkout's phone code now, and why not. */
  phoneCode: can(permissions.SETTINGS_READ).handler(async ({ context }) => {
    const ctx = { tx: context.tx, storeId: context.scope.storeId }
    const accountRequired = (await loadCustomerAccountSettings(ctx)).checkout === 'account_required'
    // Development with DEV_LOGIN_OTP: the storefront shows codes at /api/dev/otp, sending nothing.
    if (process.env.NODE_ENV !== 'production' && process.env.DEV_LOGIN_OTP === '1') {
      return { whatsapp: 'ready' as const, sms: true, accountRequired }
    }
    const { notifications } = await storeRegistries(context.tx, context.scope.storeId)
    const ready = await checkoutCodeReadiness(ctx, {
      registry: notifications,
      settingsSecret: settingsSecret(),
      allowDevChannels: process.env.NODE_ENV !== 'production',
      fresh: true,
      waitMs: 5_000,
    })
    return { ...ready, accountRequired }
  }),

  save: can(permissions.SETTINGS_MANAGE)
    .input(
      z.object({
        settings: CheckoutSettingsSchema,
        /** The cash on delivery fee, shared with Settings → Payments; null removes it. */
        codFee: PaymentAdjustmentSchema.nullable().optional(),
      }),
    )
    .handler(async ({ context, input }) => ({
      ...(await saveCheckoutSettings(
        { tx: context.tx, storeId: context.scope.storeId },
        input.codFee === undefined
          ? { settings: input.settings }
          : { settings: input.settings, codFee: input.codFee },
      )),
      pincodeDirectory: await pincodeDirectoryInstalled(),
    })),
}
