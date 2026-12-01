import { settingsSecret } from '@commerce/config'
import {
  assertDraftSellable,
  CommerceError,
  courierQuoterFor,
  type DraftInput,
  draftMarket,
  draftShipCountry,
  quoteDraftShipping,
  sellingCountries,
} from '@commerce/core'
import type { StoreTx } from '@commerce/db'
import { ORPCError } from '@orpc/server'
import { storeRegistries } from './apps.service'

/**
 * Draft orders to another country (owner, 1 Dec 2026): the market the shipping country falls
 * in, and "Add shipping" with the market's rates, ShipGlobal's live services among them.
 * Core owns the rules (`order/draft-market.ts`, `order/draft-shipping.ts`).
 */

const ctxOf = (tx: StoreTx, storeId: string) => ({ storeId, tx })

/**
 * The draft editor's market line for a country, the lines its catalog does not sell, and the
 * countries the store's live markets sell to (the Country picker lists them first; India always).
 */
export async function storeDraftMarket(
  tx: StoreTx,
  storeId: string,
  input: { countryCode: string; variantIds: string[] },
) {
  const [found, selling] = await Promise.all([
    draftMarket(ctxOf(tx, storeId), input.countryCode, input.variantIds),
    sellingCountries(tx),
  ])
  return { ...found, countries: [...(selling ?? new Set(['IN']))].sort() }
}

/**
 * The store's rates for the draft as typed, going to its address. Abroad, "Calculated by
 * courier" rates ask the connected courier app (its saved login), as checkout does.
 */
export async function quoteStoreDraftShipping(
  tx: StoreTx,
  storeId: string,
  input: {
    lines: DraftInput['lines']
    valuePaise: number
    to: { countryCode: string; pincode: string; stateCode: string }
  },
) {
  const quoter = courierQuoterFor(
    storeId,
    settingsSecret(),
    async (t) => (await storeRegistries(t, storeId)).shipping,
  )
  try {
    return await quoteDraftShipping(ctxOf(tx, storeId), input, { storeId, quoter })
  } catch (err) {
    if (err instanceof CommerceError) throw new ORPCError('BAD_REQUEST', { message: err.message })
    throw err
  }
}

/**
 * Refuse to invoice a draft that cannot be placed abroad (no market sells there, or its
 * catalog leaves a product out): the customer would pay for an order the convert refuses.
 */
export async function assertStoreDraftSellable(
  tx: StoreTx,
  storeId: string,
  draft: { id: string; shippingAddress: { country: string } | null },
) {
  try {
    await assertDraftSellable(ctxOf(tx, storeId), draft.id, draft.shippingAddress?.country)
  } catch (err) {
    if (err instanceof CommerceError) throw new ORPCError('BAD_REQUEST', { message: err.message })
    throw err
  }
}

/** The list's bulk "Send invoices": false skips a draft abroad that cannot be placed. */
export async function storeDraftSellable(tx: StoreTx, storeId: string, id: string) {
  const ctx = ctxOf(tx, storeId)
  try {
    await assertDraftSellable(ctx, id, await draftShipCountry(ctx, id))
    return true
  } catch (err) {
    if (err instanceof CommerceError) return false
    throw err
  }
}
