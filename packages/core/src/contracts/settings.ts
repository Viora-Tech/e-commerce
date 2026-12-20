/** SOURCE OF TRUTH: contractsOn, requireContracts, setContractsOn
 * WHAT:  Whether this store uses contracts with companies, kept in `store.preferences.contracts`.
 *        Off unless it says `{ "enabled": true }`.
 * WHY:   With it off, the company page, the API and the signing link behave as if the feature did
 *        not exist, so it can ship dark and be switched on per store.
 * WHERE: Switched on Customers › Companies. Every function in contracts/ that reads or writes a
 *        contract asks here first.
 */
import { store } from '@commerce/db'
import { eq, sql } from 'drizzle-orm'
import { z } from 'zod'
import type { StoreContext } from '../context'
import { ContractError } from './errors'

const ContractSettingsSchema = z.object({ enabled: z.boolean().default(false) })
type ContractSettings = z.infer<typeof ContractSettingsSchema>

function parseContractSettings(preferences: unknown): ContractSettings {
  const raw =
    preferences && typeof preferences === 'object'
      ? (preferences as { contracts?: unknown }).contracts
      : undefined
  const r = ContractSettingsSchema.safeParse(raw ?? {})
  return r.success ? r.data : { enabled: false }
}

export async function contractsOn(ctx: StoreContext): Promise<boolean> {
  const [row] = await ctx.tx
    .select({ preferences: store.preferences })
    .from(store)
    .where(eq(store.id, ctx.storeId))
  return parseContractSettings(row?.preferences).enabled
}

/** Turns contracts on or off. Nothing is deleted: turned on again, every contract is back. */
export async function setContractsOn(ctx: StoreContext, enabled: boolean): Promise<void> {
  const contracts: ContractSettings = { enabled }
  await ctx.tx
    .update(store)
    .set({
      preferences: sql`coalesce(${store.preferences}, '{}'::jsonb) || ${JSON.stringify({ contracts })}::jsonb`,
    })
    .where(eq(store.id, ctx.storeId))
}

/** Refuses everything while the store has contracts off. */
export async function requireContracts(ctx: StoreContext): Promise<void> {
  if (!(await contractsOn(ctx))) {
    throw new ContractError(
      'CONTRACTS_OFF',
      'Contracts are not turned on for this store',
      ctx.storeId,
    )
  }
}
