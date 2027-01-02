import 'server-only'

import { settingsSecret } from '@commerce/config'
import {
  createAddress,
  deleteAddress,
  setCustomerBirthday,
  setDefaultAddress,
  updateAddress,
  updateProfile,
} from '@commerce/core'
import { inStore } from './store-context'

/*
 * The bodies of the account pages' address, profile and birthday server actions (`account-actions.ts`), shared with
 * their plain-form twins under `/theme-actions/<name>` (`account-form-actions.ts`), so a page
 * drawn without React (storefront-rs) runs exactly the same writes. The caller has already read
 * the store from the hostname and the shopper from the session; nothing here trusts the form
 * for either.
 */

export type FormResult = { ok: true } | { ok: false; errors: Record<string, string> }

/** Add an address (`addressId` null) or edit one the shopper owns. */
export async function saveShopperAddress(
  storeId: string,
  customerId: string,
  addressId: string | null,
  input: Record<string, unknown>,
): Promise<FormResult> {
  const r = await inStore(storeId, (tx) =>
    addressId
      ? updateAddress({ storeId, tx }, customerId, addressId, input)
      : createAddress({ storeId, tx }, customerId, input),
  )
  return r.ok ? { ok: true } : r
}

/** Delete one of the shopper's addresses (another shopper's id changes nothing). */
export async function deleteShopperAddress(
  storeId: string,
  customerId: string,
  addressId: string,
): Promise<void> {
  await inStore(storeId, (tx) => deleteAddress({ storeId, tx }, customerId, addressId))
}

/** Make one of the shopper's addresses the default. */
export async function defaultShopperAddress(
  storeId: string,
  customerId: string,
  addressId: string,
): Promise<void> {
  await inStore(storeId, (tx) => setDefaultAddress({ storeId, tx }, customerId, addressId))
}

export type BirthdayResult = { ok: true; birthday: string | null } | { ok: false; reason: string }

/**
 * Loyalty points: the shopper adds their birthday once (`YYYY-MM-DD` from the date field; only
 * the month and day are kept), so it cannot be moved to collect birthday points again.
 */
export async function saveShopperBirthday(
  storeId: string,
  customerId: string,
  birthday: string,
): Promise<BirthdayResult> {
  const r = await inStore(storeId, (tx) =>
    setCustomerBirthday({ storeId, tx }, customerId, birthday, 'shopper'),
  )
  return r.ok ? { ok: true, birthday: r.birthday } : { ok: false, reason: r.reason }
}

/** Name, mobile and the three offers (`updateProfile`: it checks every field again). */
export async function saveShopperProfile(
  storeId: string,
  customerId: string,
  input: Record<string, unknown>,
): Promise<FormResult> {
  const r = await inStore(storeId, (tx) =>
    updateProfile({ storeId, tx }, customerId, input, settingsSecret()),
  )
  return r.ok ? { ok: true } : r
}
