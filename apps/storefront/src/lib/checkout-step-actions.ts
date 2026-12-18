'use server'

import 'server-only'

import { isAddressStepField, markAddressField } from '@commerce/core'
import { checkoutContext } from './checkout-context'
import { inStore } from './store-context'

/**
 * Checkout drop-off, address step: the shopper left an address field. Only the field's name is
 * kept on the checkout's own cart (never what was typed), with whether the PIN code lookup filled
 * the city and state. Never throws; a bad field name or no cart changes nothing.
 */
export async function noteAddressFieldAction(field: string, pinFilled: boolean): Promise<void> {
  if (!isAddressStepField(field)) return
  const ctx = await checkoutContext()
  if (!ctx) return
  await inStore(ctx.storeId, (tx) =>
    markAddressField({ storeId: ctx.storeId, tx }, ctx.cartId, field, pinFilled === true),
  ).catch(() => undefined)
}
