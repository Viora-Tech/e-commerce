import 'server-only'
import { captureCartContact, type SignedInCustomer } from '@commerce/core'
import { withStore } from '@commerce/db'
import { logger } from '@commerce/observability/logging'
import { phoneForCountry } from './checkout-form-state'
import { db } from './db'

/**
 * A signed-in shopper opened checkout: their account's contact goes on the cart, as if they had
 * left the prefilled field, unless the cart already has one (what they typed stays). Nothing for
 * staff using "Sign in as customer": that visit is not the shopper's. Never touches marketing
 * consent. Run it in `after()`: the shopper never waits for it, and it never throws.
 */
export async function saveAccountContact(
  storeId: string,
  cartId: string,
  me: SignedInCustomer,
): Promise<void> {
  if (me.impersonatedBy || (!me.email && !me.phone)) return
  const contact = {
    email: me.email ?? undefined,
    // Written as the form's phone field would: ten digits for an Indian number.
    phone: me.phone ? phoneForCountry(me.phone, 'IN') : undefined,
    name: me.name ?? undefined,
  }
  try {
    await withStore(db(), storeId, (tx) =>
      captureCartContact({ storeId, tx }, cartId, contact, { onlyIfEmpty: true }),
    )
  } catch (error) {
    logger.warn('saving the account contact on checkout failed', { storeId, error: String(error) })
  }
}
