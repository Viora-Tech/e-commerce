/** The Cart drawer app's router guards: the app must be installed, and its own refusals reach the admin as PRECONDITION_FAILED with their message. */
import { CartDrawerIncomplete, CartDrawerNotSetUp, cartUpsellInstalled } from '@commerce/core'
import type { StoreTx } from '@commerce/db'
import { ORPCError } from '@orpc/server'

export type CartUpsellCtx = { tx: StoreTx; scope: { storeId: string } }

export const cartUpsellCtx = (context: CartUpsellCtx) => ({
  storeId: context.scope.storeId,
  tx: context.tx,
})

/** PRECONDITION_FAILED when the store has not installed the app. */
export async function requireCartUpsell(context: CartUpsellCtx): Promise<void> {
  if (!(await cartUpsellInstalled(context.tx, context.scope.storeId))) {
    throw new ORPCError('PRECONDITION_FAILED', { message: 'Install the Cart drawer app first' })
  }
}

/** The app's own refusals as PRECONDITION_FAILED with their message. */
export async function asPrecondition<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work()
  } catch (err) {
    if (err instanceof CartDrawerNotSetUp || err instanceof CartDrawerIncomplete) {
      throw new ORPCError('PRECONDITION_FAILED', { message: err.message })
    }
    throw err
  }
}
